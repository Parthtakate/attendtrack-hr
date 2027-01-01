import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/dio_client.dart';

final employeesRepositoryProvider = Provider<EmployeesRepository>((ref) {
  return EmployeesRepository(ref.read(dioClientProvider));
});

class EmployeesRepository {
  EmployeesRepository(this._dio);

  final Dio _dio;

  Future<List<Map<String, dynamic>>> listEmployees({
    String? search,
    String? department,
    bool? isActive,
    int page = 1,
  }) async {
    final res = await _dio.get<Map<String, dynamic>>(
      '/employees',
      queryParameters: {
        if (search != null && search.isNotEmpty) 'search': search,
        if (department != null && department.isNotEmpty) 'department': department,
        if (isActive != null) 'isActive': isActive.toString(),
        'page': page,
      },
    );
    final data = res.data?['data'] as Map<String, dynamic>? ?? {};
    final items = data['items'] as List<dynamic>? ?? [];
    return items.cast<Map<String, dynamic>>();
  }

  Future<Map<String, dynamic>> getEmployee(String id) async {
    final res = await _dio.get<Map<String, dynamic>>('/employees/$id');
    return res.data?['data'] as Map<String, dynamic>? ?? {};
  }

  /// The result names the months whose payroll is already finalized.
  Future<Map<String, dynamic>> updateEmployee(
    String id,
    Map<String, dynamic> payload,
  ) async {
    final res = await _dio.patch<Map<String, dynamic>>(
      '/employees/$id',
      data: payload,
    );
    return res.data?['data'] as Map<String, dynamic>? ?? {};
  }
}
