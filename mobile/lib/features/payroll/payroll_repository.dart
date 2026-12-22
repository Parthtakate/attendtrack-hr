import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';
import '../../core/network/dio_client.dart';

final payrollRepositoryProvider = Provider<PayrollRepository>((ref) {
  return PayrollRepository(ref.read(dioClientProvider));
});

class PayrollRepository {
  PayrollRepository(this._dio);

  final Dio _dio;
  static const _uuid = Uuid();

  Future<List<Map<String, dynamic>>> listBatches() async {
    final res = await _dio.get<Map<String, dynamic>>('/payroll');
    final list = res.data?['data'] as List<dynamic>? ?? [];
    return list.cast<Map<String, dynamic>>();
  }

  Future<Map<String, dynamic>> generateDraft({
    required int month,
    required int year,
  }) async {
    // Working days are computed by the backend from the India holiday
    // calendar, company holidays and weekly offs. No hardcoded 26 is sent.
    final res = await _dio.post<Map<String, dynamic>>(
      '/payroll/generate',
      data: {'month': month, 'year': year},
      options: Options(headers: {'x-idempotency-key': _uuid.v4()}),
    );
    return res.data?['data'] as Map<String, dynamic>? ?? {};
  }

  /// Actual working days computed from the India holiday calendar,
  /// company holidays and configured weekly offs.
  Future<Map<String, dynamic>> getMonthWorkingDays({
    required int month,
    required int year,
  }) async {
    final res = await _dio.get<Map<String, dynamic>>(
      '/holidays/working-days',
      queryParameters: {'month': month, 'year': year},
    );
    return res.data?['data'] as Map<String, dynamic>? ?? {};
  }

  Future<Map<String, dynamic>> getBatch(String batchId) async {
    final res = await _dio.get<Map<String, dynamic>>('/payroll/$batchId');
    return res.data?['data'] as Map<String, dynamic>? ?? {};
  }

  Future<void> finalizeBatch(String batchId) async {
    await _dio.patch<void>('/payroll/$batchId/finalize');
  }

  Future<List<Map<String, dynamic>>> getEmployeePayslips(String employeeId) async {
    final res = await _dio.get<Map<String, dynamic>>('/payroll/employee/$employeeId');
    final list = res.data?['data'] as List<dynamic>? ?? [];
    return list.cast<Map<String, dynamic>>();
  }

  Future<String> getPayslipSignedUrl(String batchId, String employeeId) async {
    final res = await _dio.get<Map<String, dynamic>>(
      '/payroll/$batchId/payslip/$employeeId',
    );
    final data = res.data?['data'] as Map<String, dynamic>? ?? {};
    return data['signedUrl'] as String;
  }
}
