import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/dio_client.dart';

final adminRepositoryProvider = Provider<AdminRepository>((ref) {
  return AdminRepository(ref.read(dioClientProvider));
});

class AdminRepository {
  AdminRepository(this._dio);

  final Dio _dio;

  Future<void> createEmployee(Map<String, dynamic> payload) async {
    await _dio.post<void>('/employees', data: payload);
  }

  Future<void> updateEmployee(String id, Map<String, dynamic> payload) async {
    await _dio.patch<void>('/employees/$id', data: payload);
  }

  Future<void> assignRole(String id, String role) async {
    await _dio.patch<void>('/employees/$id/role', data: {'role': role});
  }

  Future<void> assignSupervisor(String employeeId, String supervisorId) async {
    await _dio.post<void>(
      '/employees/$employeeId/supervisor',
      data: {'supervisorId': supervisorId},
    );
  }

  /// The result names the months whose payroll is already finalized.
  Future<Map<String, dynamic>> createSalaryConfig(
    String employeeId,
    Map<String, dynamic> payload,
  ) async {
    final res = await _dio.post<Map<String, dynamic>>(
      '/employees/$employeeId/salary',
      data: payload,
    );
    return res.data?['data'] as Map<String, dynamic>? ?? {};
  }

  /// Sets a temporary password for the user with this phone number.
  Future<void> resetPassword({
    required String phone,
    required String newPassword,
  }) async {
    await _dio.post<void>(
      '/auth/reset-password',
      data: {'phone': phone, 'newPassword': newPassword},
    );
  }

  Future<void> resetDeviceBinding(String employeeId, String reason) async {
    await _dio.delete<void>(
      '/employees/$employeeId/device-binding',
      data: {'reason': reason},
    );
  }

  Future<List<Map<String, dynamic>>> getAuditLogs({
    String? module,
    int page = 1,
  }) async {
    final res = await _dio.get<Map<String, dynamic>>(
      '/employees/audit-logs/list',
      queryParameters: {
        if (module != null && module.isNotEmpty) 'module': module,
        'page': page,
      },
    );
    final data = res.data?['data'] as Map<String, dynamic>? ?? {};
    final items = data['items'] as List<dynamic>? ?? [];
    return items.cast<Map<String, dynamic>>();
  }
}
