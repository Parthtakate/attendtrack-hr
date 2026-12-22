import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';
import '../../core/network/dio_client.dart';

final leavesRepositoryProvider = Provider<LeavesRepository>((ref) {
  return LeavesRepository(ref.read(dioClientProvider));
});

class LeavesRepository {
  LeavesRepository(this._dio);

  final Dio _dio;
  static const _uuid = Uuid();

  Future<List<Map<String, dynamic>>> getBalances(String employeeId, int year) async {
    final res = await _dio.get<Map<String, dynamic>>(
      '/leaves/balances/$employeeId',
      queryParameters: {'year': year},
    );
    final list = res.data?['data'] as List<dynamic>? ?? [];
    return list.cast<Map<String, dynamic>>();
  }

  Future<List<Map<String, dynamic>>> getLeaves({
    String? employeeId,
    String? status,
  }) async {
    final res = await _dio.get<Map<String, dynamic>>(
      '/leaves',
      queryParameters: {
        if (employeeId != null) 'employeeId': employeeId,
        if (status != null) 'status': status,
      },
    );
    final data = res.data?['data'] as Map<String, dynamic>? ?? {};
    final items = data['items'] as List<dynamic>? ?? [];
    return items.cast<Map<String, dynamic>>();
  }

  Future<void> applyLeave({
    required String type,
    required String startDate,
    required String endDate,
    required bool isHalfDay,
    String? reason,
  }) async {
    await _dio.post<void>(
      '/leaves',
      data: {
        'type': type,
        'startDate': startDate,
        'endDate': endDate,
        'isHalfDay': isHalfDay,
        if (reason != null && reason.isNotEmpty) 'reason': reason,
      },
      options: Options(headers: {'x-idempotency-key': _uuid.v4()}),
    );
  }

  Future<void> approveLeave(String leaveId, {String? reviewNote}) async {
    await _dio.patch<void>(
      '/leaves/$leaveId/approve',
      data: {if (reviewNote != null) 'reviewNote': reviewNote},
    );
  }

  Future<void> rejectLeave(String leaveId, {String? reviewNote}) async {
    await _dio.patch<void>(
      '/leaves/$leaveId/reject',
      data: {if (reviewNote != null) 'reviewNote': reviewNote},
    );
  }
}
