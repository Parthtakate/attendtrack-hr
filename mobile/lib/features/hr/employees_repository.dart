import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/dio_client.dart';

final employeesRepositoryProvider = Provider<EmployeesRepository>((ref) {
  return EmployeesRepository(ref.read(dioClientProvider));
});

/// One page of employees, and how many pages there are in all.
typedef EmployeePage = ({List<Map<String, dynamic>> items, int totalPages});

class EmployeesRepository {
  EmployeesRepository(this._dio);

  final Dio _dio;

  /// The server gives at most 100 per page.
  static const pageSize = 100;

  Future<EmployeePage> listEmployees({
    String? search,
    String? department,
    bool? isActive,
    int page = 1,
    int limit = pageSize,
  }) async {
    final res = await _dio.get<Map<String, dynamic>>(
      '/employees',
      queryParameters: {
        if (search != null && search.isNotEmpty) 'search': search,
        if (department != null && department.isNotEmpty) 'department': department,
        if (isActive != null) 'isActive': isActive.toString(),
        'page': page,
        'limit': limit,
      },
    );
    final data = res.data?['data'] as Map<String, dynamic>? ?? {};
    final items = data['items'] as List<dynamic>? ?? [];
    final meta = data['meta'] as Map<String, dynamic>? ?? {};
    return (
      items: items.cast<Map<String, dynamic>>(),
      totalPages: meta['totalPages'] as int? ?? 1,
    );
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
