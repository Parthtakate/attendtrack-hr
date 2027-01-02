import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/dio_client.dart';
import '../../core/services/foreground_location_service.dart';

final locationTimelineRepositoryProvider =
    Provider<LocationTimelineRepository>((ref) {
  return LocationTimelineRepository(ref.read(dioClientProvider));
});

class TimelinePoint {
  TimelinePoint({
    required this.type,
    required this.lat,
    required this.lng,
    required this.timestamp,
    this.accuracy,
    this.batteryLevel,
  });

  factory TimelinePoint.fromJson(Map<String, dynamic> json) {
    return TimelinePoint(
      type: json['type'] as String,
      lat: (json['lat'] as num).toDouble(),
      lng: (json['lng'] as num).toDouble(),
      timestamp: DateTime.parse(json['timestamp'] as String),
      accuracy: (json['accuracy'] as num?)?.toDouble(),
      batteryLevel: json['batteryLevel'] as int?,
    );
  }

  final String type;
  final double lat;
  final double lng;
  final DateTime timestamp;
  final double? accuracy;
  final int? batteryLevel;
}

class LocationTimelineData {
  LocationTimelineData({
    required this.employeeId,
    required this.date,
    required this.points,
    required this.totalDistanceMetres,
    this.lastLocationAt,
    this.isCheckedIn,
    this.checkInSelfieUrl,
    this.checkOutSelfieUrl,
  });

  factory LocationTimelineData.fromJson(Map<String, dynamic> json) {
    final rawPoints = (json['points'] as List<dynamic>? ?? [])
        .map((e) => TimelinePoint.fromJson(e as Map<String, dynamic>))
        .toList();
    return LocationTimelineData(
      employeeId: json['employeeId'] as String,
      date: json['date'] as String,
      points: rawPoints,
      totalDistanceMetres: (json['totalDistanceMetres'] as num? ?? 0).toInt(),
      lastLocationAt: DateTime.tryParse(json['lastLocationAt']?.toString() ?? ''),
      isCheckedIn: json['isCheckedIn'] as bool?,
      checkInSelfieUrl: json['checkInSelfieUrl'] as String?,
      checkOutSelfieUrl: json['checkOutSelfieUrl'] as String?,
    );
  }

  final String employeeId;
  final String date;
  final List<TimelinePoint> points;
  final int totalDistanceMetres;

  /// When the phone last sent its location. Later than the last point when the
  /// person has not moved, because such a location is not stored again.
  final DateTime? lastLocationAt;

  /// False once the shift is closed, also by HR. Null from an older server.
  final bool? isCheckedIn;
  final String? checkInSelfieUrl;
  final String? checkOutSelfieUrl;

  /// Where the person is now: the last point of a shift that is still open.
  TimelinePoint? get currentPoint {
    if (points.isEmpty ||
        isCheckedIn == false ||
        points.any((p) => p.type == 'CHECK_OUT') ||
        ForegroundLocationService.isShiftOver(points.first.timestamp)) {
      return null;
    }
    return points.last;
  }
}

class LocationTimelineRepository {
  LocationTimelineRepository(this._dio);

  final Dio _dio;

  Future<LocationTimelineData> getTimeline({
    required String employeeId,
    required String date,
  }) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/location/timeline',
      queryParameters: {'employeeId': employeeId, 'date': date},
    );
    final data = response.data?['data'] as Map<String, dynamic>? ?? {};
    return LocationTimelineData.fromJson(data);
  }
}
