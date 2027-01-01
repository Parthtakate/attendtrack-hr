enum FieldVisitStatus {
  ASSIGNED,
  IN_PROGRESS,
  COMPLETED,
  CANCELLED,
}

enum LocationSource {
  CURRENT_GPS,
  MAP,
  SEARCH,
  MANUAL,
}

class PickedLocation {
  const PickedLocation({
    required this.lat,
    required this.lng,
    this.address,
    required this.source,
    this.accuracy,
    this.capturedAt,
    required this.confirmedAt,
  });

  final double lat;
  final double lng;
  final String? address;
  final LocationSource source;
  final double? accuracy;
  final DateTime? capturedAt;
  final DateTime confirmedAt;
}

class OfflineVisitAction {
  OfflineVisitAction({
    required this.id,
    this.userId,
    required this.visitId,
    required this.status,
    this.remarks,
    this.completionDetails,
    this.lat,
    this.lng,
    this.accuracy,
    required this.capturedAt,
    required this.idempotencyKey,
    this.gpsUnavailable = false,
    this.gpsFailureReason,
    this.syncStatus = 'PENDING_SYNC',
    this.lastError,
  });

  final String id;
  final String? userId;
  final String visitId;
  final String status;
  final String? remarks;
  final String? completionDetails;
  final double? lat;
  final double? lng;
  final double? accuracy;
  final String capturedAt;
  final String idempotencyKey;
  final bool gpsUnavailable;
  final String? gpsFailureReason;

  /// PENDING_SYNC, SYNC_FAILED (tried, will be tried again), SYNCED or
  /// REFUSED (the API said no, so it is not sent again).
  String syncStatus;
  String? lastError;

  bool get isPending =>
      syncStatus == 'PENDING_SYNC' || syncStatus == 'SYNC_FAILED';

  Map<String, dynamic> toMap() => {
        'id': id,
        'user_id': userId,
        'visit_id': visitId,
        'status': status,
        'remarks': remarks,
        'completion_details': completionDetails,
        'lat': lat,
        'lng': lng,
        'accuracy': accuracy,
        'captured_at': capturedAt,
        'idempotency_key': idempotencyKey,
        'gps_unavailable': gpsUnavailable ? 1 : 0,
        'gps_failure_reason': gpsFailureReason,
        'sync_status': syncStatus,
        'last_error': lastError,
      };

  factory OfflineVisitAction.fromMap(Map<String, dynamic> m) =>
      OfflineVisitAction(
        id: m['id'] as String,
        userId: m['user_id'] as String?,
        visitId: m['visit_id'] as String,
        status: m['status'] as String,
        remarks: m['remarks'] as String?,
        completionDetails: m['completion_details'] as String?,
        lat: (m['lat'] as num?)?.toDouble(),
        lng: (m['lng'] as num?)?.toDouble(),
        accuracy: (m['accuracy'] as num?)?.toDouble(),
        capturedAt: m['captured_at'] as String,
        idempotencyKey: m['idempotency_key'] as String,
        gpsUnavailable: (m['gps_unavailable'] as int? ?? 0) == 1,
        gpsFailureReason: m['gps_failure_reason'] as String?,
        syncStatus: (m['sync_status'] as String?) ?? 'PENDING_SYNC',
        lastError: m['last_error'] as String?,
      );
}

class FieldVisit {
  FieldVisit({
    required this.id,
    required this.title,
    required this.purpose,
    required this.employeeId,
    required this.employeeName,
    required this.visitDate,
    required this.scheduledTime,
    this.customerName,
    this.address,
    this.landmark,
    this.instructions,
    this.lat,
    this.lng,
    this.locationSource,
    this.destinationAccuracy,
    this.geofenceRadiusM = 100,
    this.status = FieldVisitStatus.ASSIGNED,
    this.remarks,
    this.completionDetails,
    this.checkInLat,
    this.checkInLng,
    this.checkInAccuracy,
    this.checkInAt,
    this.checkInDistanceM,
    this.verificationStatus,
    this.gpsFailureReason,
  });

  final String id;
  final String title;
  final String purpose;
  final String employeeId;
  final String employeeName;
  final String visitDate;
  final String scheduledTime;
  final String? customerName;
  final String? address;
  final String? landmark;
  final String? instructions;
  final double? lat;
  final double? lng;
  final String? locationSource;
  final double? destinationAccuracy;
  final int geofenceRadiusM;
  FieldVisitStatus status;
  String? remarks;
  String? completionDetails;
  final double? checkInLat;
  final double? checkInLng;
  final double? checkInAccuracy;
  final String? checkInAt;
  final double? checkInDistanceM;
  final String? verificationStatus;
  final String? gpsFailureReason;
}
