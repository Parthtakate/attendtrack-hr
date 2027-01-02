import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';
import '../../core/network/api_error_mapper.dart';
import '../../core/network/dio_client.dart';
import '../auth/auth_repository.dart';
import 'field_visit_models.dart';

final fieldVisitRepositoryProvider = Provider<FieldVisitRepository>((ref) {
  return FieldVisitRepository(
    ref.read(dioClientProvider),
    () => ref.read(currentUserProvider)?.id,
  );
});

/// One page of visits, the latest date first, and how many pages there are in all.
typedef FieldVisitPage = ({List<FieldVisit> items, int totalPages});

class FieldVisitRepository {
  FieldVisitRepository(this._dio, [this._currentUserId]);

  final Dio _dio;
  final String? Function()? _currentUserId;
  Database? _db;

  Future<Database> _getDb() async {
    if (_db != null) return _db!;
    final dbPath = await getDatabasesPath();
    _db = await openDatabase(
      p.join(dbPath, 'field_visit_offline_queue.db'),
      version: 2,
      onCreate: (db, version) async {
        await db.execute('''
          CREATE TABLE offline_visit_actions (
            id TEXT PRIMARY KEY,
            user_id TEXT,
            visit_id TEXT NOT NULL,
            status TEXT NOT NULL,
            remarks TEXT,
            completion_details TEXT,
            lat REAL,
            lng REAL,
            accuracy REAL,
            captured_at TEXT NOT NULL,
            idempotency_key TEXT NOT NULL UNIQUE,
            gps_unavailable INTEGER NOT NULL DEFAULT 0,
            gps_failure_reason TEXT,
            sync_status TEXT NOT NULL DEFAULT 'PENDING_SYNC',
            last_error TEXT
          )
        ''');
      },
      onUpgrade: (db, oldVersion, newVersion) => db.execute(
        'ALTER TABLE offline_visit_actions ADD COLUMN user_id TEXT',
      ),
    );
    return _db!;
  }

  Future<void> enqueueOfflineAction(OfflineVisitAction action) async {
    final db = await _getDb();
    await db.insert(
      'offline_visit_actions',
      action.toMap(),
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  /// Only the signed-in user's, as a phone can be shared.
  Future<List<OfflineVisitAction>> getOfflineActions() async {
    final db = await _getDb();
    final rows = await db.query(
      'offline_visit_actions',
      where: 'user_id = ?',
      whereArgs: [_currentUserId?.call() ?? ''],
      orderBy: 'captured_at DESC',
    );
    return rows.map(OfflineVisitAction.fromMap).toList();
  }

  /// Sends [action], or keeps it on the phone when the API cannot be reached.
  /// Returns true when it was kept. A refusal is thrown.
  Future<bool> sendOrQueue(OfflineVisitAction action) async {
    // Earlier updates of this visit go first, so they cannot overwrite this one
    // when they are sent later.
    for (final earlier in await _pendingActions()) {
      if (earlier.visitId != action.visitId) continue;
      await _syncAction(earlier);
      if (earlier.isPending) {
        await enqueueOfflineAction(action);
        return true;
      }
    }
    try {
      await _sendAction(action);
      return false;
    } catch (e) {
      if (!ApiErrorMapper.isConnectionFailure(e)) rethrow;
      await enqueueOfflineAction(action);
      return true;
    }
  }

  /// [error] is the first failure, so the screen can say why.
  Future<({int synced, int failed, Object? error})> syncPendingActions() async {
    int syncedCount = 0;
    int failedCount = 0;
    Object? firstError;
    final waitingVisits = <String>{};
    for (final action in await _pendingActions()) {
      // Updates of one visit must arrive in order.
      if (waitingVisits.contains(action.visitId)) {
        failedCount++;
        continue;
      }
      final error = await _syncAction(action);
      if (error == null) {
        syncedCount++;
      } else {
        failedCount++;
        firstError ??= error;
        if (action.isPending) waitingVisits.add(action.visitId);
      }
    }
    return (synced: syncedCount, failed: failedCount, error: firstError);
  }

  /// Oldest first.
  Future<List<OfflineVisitAction>> _pendingActions() async =>
      (await getOfflineActions()).reversed.where((a) => a.isPending).toList();

  /// Sends a queued [action] and records the result. Returns the error, if any.
  Future<Object?> _syncAction(OfflineVisitAction action) async {
    Object? error;
    try {
      await _sendAction(action);
      action.syncStatus = 'SYNCED';
    } catch (e) {
      error = e;
      action.syncStatus =
          ApiErrorMapper.isRefusal(e) ? 'REFUSED' : 'SYNC_FAILED';
    }
    action.lastError = error?.toString();
    await enqueueOfflineAction(action);
    return error;
  }

  Future<void> _sendAction(OfflineVisitAction action) => updateStatus(
        visitId: action.visitId,
        status: FieldVisitStatus.values.firstWhere(
          (e) => e.name == action.status,
          orElse: () => FieldVisitStatus.IN_PROGRESS,
        ),
        remarks: action.remarks,
        completionDetails: action.completionDetails,
        lat: action.lat,
        lng: action.lng,
        accuracy: action.accuracy,
        capturedAt: action.capturedAt,
        idempotencyKey: action.idempotencyKey,
        gpsUnavailable: action.gpsUnavailable,
        gpsFailureReason: action.gpsFailureReason,
      );

  double? _toDouble(dynamic v) {
    if (v == null) return null;
    if (v is num) return v.toDouble();
    return double.tryParse(v.toString());
  }

  /// The server gives at most 100 per page.
  Future<FieldVisitPage> listVisits({
    FieldVisitStatus? status,
    int page = 1,
  }) async {
    final res = await _dio.get<Map<String, dynamic>>(
      '/field-visits',
      queryParameters: {
        if (status != null) 'status': status.name,
        'page': page,
        'limit': 100,
      },
    );
    final data = res.data?['data'] as Map<String, dynamic>? ?? {};
    final items = (data['items'] as List<dynamic>? ?? [])
        .cast<Map<String, dynamic>>();

    final meta = data['meta'] as Map<String, dynamic>? ?? {};
    return (
      items: items.map(_fromJson).toList(),
      totalPages: meta['totalPages'] as int? ?? 1,
    );
  }

  FieldVisit _fromJson(Map<String, dynamic> j) {
    final emp = j['employee'] as Map<String, dynamic>?;
    return FieldVisit(
      id: j['id'] as String,
      title: j['title'] as String,
      purpose: j['purpose'] as String,
      employeeId: j['employeeId'] as String,
      employeeName: (emp?['name'] as String?) ?? (j['employeeId'] as String),
      visitDate: (j['visitDate'] as String).substring(0, 10),
      scheduledTime: j['scheduledTime'] as String,
      customerName: j['customerName'] as String?,
      address: j['address'] as String?,
      landmark: j['landmark'] as String?,
      instructions: j['instructions'] as String?,
      lat: _toDouble(j['lat']),
      lng: _toDouble(j['lng']),
      locationSource: j['locationSource'] as String?,
      destinationAccuracy: _toDouble(j['destinationAccuracy']),
      geofenceRadiusM: (j['geofenceRadiusM'] as int?) ?? 100,
      status: FieldVisitStatus.values.firstWhere(
        (e) => e.name == j['status'],
        orElse: () => FieldVisitStatus.ASSIGNED,
      ),
      remarks: j['remarks'] as String?,
      completionDetails: j['completionDetails'] as String?,
      checkInLat: _toDouble(j['checkInLat']),
      checkInLng: _toDouble(j['checkInLng']),
      checkInAccuracy: _toDouble(j['checkInAccuracy']),
      checkInAt: j['checkInAt'] as String?,
      checkInDistanceM: _toDouble(j['checkInDistanceM']),
      verificationStatus: j['verificationStatus'] as String?,
      gpsFailureReason: j['gpsFailureReason'] as String?,
    );
  }

  Future<FieldVisit> getVisit(String visitId) async {
    final res = await _dio.get<Map<String, dynamic>>('/field-visits/$visitId');
    final data = res.data?['data'] as Map<String, dynamic>? ?? {};
    return _fromJson(data);
  }

  Future<void> assignVisit(String visitId, String employeeId) async {
    await _dio.patch<void>(
      '/field-visits/$visitId/assign',
      data: {'employeeId': employeeId},
    );
  }

  Future<List<Map<String, dynamic>>> geocodeAddress(String query) async {
    final res = await _dio.get<Map<String, dynamic>>(
      '/field-visits/geocode',
      queryParameters: {'q': query},
    );
    final data = res.data?['data'] as Map<String, dynamic>? ?? {};
    final results = (data['results'] as List<dynamic>? ?? []);
    return results.map((e) => Map<String, dynamic>.from(e as Map)).toList();
  }

  Future<String?> reverseGeocode(double lat, double lng) async {
    try {
      final res = await _dio.get<Map<String, dynamic>>(
        '/field-visits/reverse-geocode',
        queryParameters: {'lat': lat, 'lng': lng},
      );
      final data = res.data?['data'] as Map<String, dynamic>? ?? {};
      return data['address'] as String?;
    } catch (_) {
      return null;
    }
  }

  Future<void> createVisit({
    required String title,
    required String purpose,
    required String employeeId,
    required String visitDate,
    required String scheduledTime,
    String? customerName,
    String? address,
    String? landmark,
    String? instructions,
    required double lat,
    required double lng,
    String? locationSource,
    double? destinationAccuracy,
    String? locationCapturedAt,
    String? locationConfirmedAt,
    int geofenceRadiusM = 100,
  }) async {
    await _dio.post<void>(
      '/field-visits',
      data: {
        'title': title,
        'purpose': purpose,
        'employeeId': employeeId,
        'visitDate': visitDate,
        'scheduledTime': scheduledTime,
        if (customerName != null && customerName.isNotEmpty)
          'customerName': customerName,
        if (address != null && address.isNotEmpty) 'address': address,
        if (landmark != null && landmark.isNotEmpty) 'landmark': landmark,
        if (instructions != null && instructions.isNotEmpty)
          'instructions': instructions,
        'lat': lat,
        'lng': lng,
        if (locationSource != null) 'locationSource': locationSource,
        if (destinationAccuracy != null)
          'destinationAccuracy': destinationAccuracy,
        if (locationCapturedAt != null)
          'locationCapturedAt': locationCapturedAt,
        if (locationConfirmedAt != null)
          'locationConfirmedAt': locationConfirmedAt,
        'geofenceRadiusM': geofenceRadiusM,
      },
    );
  }

  Future<void> updateStatus({
    required String visitId,
    required FieldVisitStatus status,
    String? remarks,
    String? completionDetails,
    double? lat,
    double? lng,
    double? accuracy,
    String? capturedAt,
    String? idempotencyKey,
    bool gpsUnavailable = false,
    String? gpsFailureReason,
  }) async {
    await _dio.patch<void>(
      '/field-visits/$visitId/status',
      data: {
        'status': status.name,
        if (remarks != null && remarks.isNotEmpty) 'remarks': remarks,
        if (completionDetails != null && completionDetails.isNotEmpty)
          'completionDetails': completionDetails,
        if (lat != null) 'lat': lat,
        if (lng != null) 'lng': lng,
        if (accuracy != null) 'accuracy': accuracy,
        if (capturedAt != null) 'capturedAt': capturedAt,
        if (idempotencyKey != null) 'idempotencyKey': idempotencyKey,
        if (gpsUnavailable) 'gpsUnavailable': true,
        if (gpsFailureReason != null && gpsFailureReason.isNotEmpty)
          'gpsFailureReason': gpsFailureReason,
      },
    );
  }

  Future<void> reviewException({
    required String visitId,
    required String decision,
    String? note,
  }) async {
    await _dio.patch<void>(
      '/field-visits/$visitId/exception-review',
      data: {
        'decision': decision,
        if (note != null && note.isNotEmpty) 'note': note,
      },
    );
  }
}
