import 'dart:typed_data';
import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';
import '../../core/network/dio_client.dart';

final attendanceRepositoryProvider = Provider<AttendanceRepository>((ref) {
  return AttendanceRepository(ref.read(dioClientProvider));
});

class AttendanceRepository {
  AttendanceRepository(this._dio);

  final Dio _dio;
  static const _uuid = Uuid();

  Future<Map<String, dynamic>> checkIn({
    required Uint8List selfieBytes,
    required double lat,
    required double lng,
    required double accuracy,
    required String deviceId,
  }) async {
    final formData = FormData.fromMap({
      'lat': lat,
      'lng': lng,
      'accuracy': accuracy,
      'deviceId': deviceId,
      'selfie': MultipartFile.fromBytes(
        selfieBytes,
        filename: 'checkin.webp',
        contentType: DioMediaType('image', 'webp'),
      ),
    });

    final response = await _dio.post<Map<String, dynamic>>(
      '/attendance/check-in',
      data: formData,
      options: Options(
        headers: {'x-idempotency-key': _uuid.v4()},
      ),
    );
    return response.data ?? <String, dynamic>{};
  }

  Future<Map<String, dynamic>> checkOut({
    required String attendanceId,
    required Uint8List selfieBytes,
    required double lat,
    required double lng,
    required double accuracy,
  }) async {
    final formData = FormData.fromMap({
      'lat': lat,
      'lng': lng,
      'accuracy': accuracy,
      'selfie': MultipartFile.fromBytes(
        selfieBytes,
        filename: 'checkout.webp',
        contentType: DioMediaType('image', 'webp'),
      ),
    });

    final response = await _dio.patch<Map<String, dynamic>>(
      '/attendance/$attendanceId/check-out',
      data: formData,
      options: Options(
        headers: {'x-idempotency-key': _uuid.v4()},
      ),
    );
    return response.data ?? <String, dynamic>{};
  }

  /// Records for one employee or the whole company, for a month or one [date]
  /// (`YYYY-MM-DD` in India). The server gives at most 100 per page.
  Future<List<Map<String, dynamic>>> getAttendanceHistory({
    String? employeeId,
    int? month,
    int? year,
    String? date,
    int page = 1,
    int limit = 31,
  }) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/attendance',
      queryParameters: {
        if (employeeId != null) 'employeeId': employeeId,
        if (month != null) 'month': month,
        if (year != null) 'year': year,
        if (date != null) 'date': date,
        'page': page,
        'limit': limit,
      },
    );
    final data = response.data?['data'] as Map<String, dynamic>? ?? {};
    final items = data['items'] as List<dynamic>? ?? [];
    return items.cast<Map<String, dynamic>>();
  }

  /// Past shifts that were never checked out, newest first.
  Future<List<Map<String, dynamic>>> getMissedCheckOuts() async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/attendance',
      queryParameters: {'missedCheckOut': true, 'limit': 100},
    );
    final data = response.data?['data'] as Map<String, dynamic>? ?? {};
    final items = data['items'] as List<dynamic>? ?? [];
    return items.cast<Map<String, dynamic>>();
  }

  /// The result names the months whose payroll is already finalized.
  Future<Map<String, dynamic>> correctCheckOut({
    required String attendanceId,
    required DateTime checkOutAt,
    required String reason,
  }) async {
    final response = await _dio.patch<Map<String, dynamic>>(
      '/attendance/$attendanceId/manual-update',
      data: {
        'checkOutAt': checkOutAt.toUtc().toIso8601String(),
        'reason': reason,
      },
    );
    return response.data?['data'] as Map<String, dynamic>? ?? {};
  }

  Future<Map<String, dynamic>> getTodayState() async {
    final response = await _dio.get<Map<String, dynamic>>('/attendance/today');
    return response.data?['data'] as Map<String, dynamic>? ?? {};
  }
}
