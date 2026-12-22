import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/dio_client.dart';

final holidaysRepositoryProvider = Provider<HolidaysRepository>((ref) {
  return HolidaysRepository(ref.read(dioClientProvider));
});

class HolidaysRepository {
  HolidaysRepository(this._dio);

  final Dio _dio;

  Future<Map<String, dynamic>> getConfig() async {
    final res = await _dio.get<Map<String, dynamic>>('/holidays/config');
    return res.data?['data'] as Map<String, dynamic>? ?? {};
  }

  Future<Map<String, dynamic>> updateConfig({
    required String stateCode,
    required List<String> weeklyOffs,
    List<String>? observedHolidayDates,
    List<String>? disabledHolidayDates,
  }) async {
    final res = await _dio.patch<Map<String, dynamic>>(
      '/holidays/config',
      data: {
        'stateCode': stateCode,
        'weeklyOffs': weeklyOffs,
        if (observedHolidayDates != null) 'observedHolidayDates': observedHolidayDates,
        if (disabledHolidayDates != null) 'disabledHolidayDates': disabledHolidayDates,
      },
    );
    return res.data?['data'] as Map<String, dynamic>? ?? {};
  }

  Future<Map<String, dynamic>> getCalendar({
    required int month,
    required int year,
  }) async {
    final res = await _dio.get<Map<String, dynamic>>(
      '/holidays/calendar',
      queryParameters: {'month': month, 'year': year},
    );
    return res.data?['data'] as Map<String, dynamic>? ?? {};
  }

  Future<Map<String, dynamic>> getWorkingDays({
    required int month,
    required int year,
  }) async {
    final res = await _dio.get<Map<String, dynamic>>(
      '/holidays/working-days',
      queryParameters: {'month': month, 'year': year},
    );
    return res.data?['data'] as Map<String, dynamic>? ?? {};
  }

  Future<List<Map<String, dynamic>>> getCompanyHolidays() async {
    final res = await _dio.get<Map<String, dynamic>>('/holidays/company');
    final list = res.data?['data'] as List<dynamic>? ?? [];
    return list.cast<Map<String, dynamic>>();
  }

  Future<void> createCompanyHoliday({
    required String name,
    required String date,
    String? stateCode,
  }) async {
    await _dio.post<void>(
      '/holidays/company',
      data: {
        'name': name,
        'date': date,
        if (stateCode != null) 'stateCode': stateCode,
      },
    );
  }

  Future<void> updateCompanyHoliday(
    String id, {
    String? name,
    String? date,
    String? stateCode,
    bool? isActive,
  }) async {
    await _dio.patch<void>(
      '/holidays/company/$id',
      data: {
        if (name != null) 'name': name,
        if (date != null) 'date': date,
        if (stateCode != null) 'stateCode': stateCode,
        if (isActive != null) 'isActive': isActive,
      },
    );
  }

  Future<void> deactivateCompanyHoliday(String id) async {
    await _dio.delete<void>('/holidays/company/$id');
  }
}
