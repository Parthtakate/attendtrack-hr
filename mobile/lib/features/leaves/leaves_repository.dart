import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/dio_client.dart';

final leavesRepositoryProvider = Provider<LeavesRepository>((ref) {
  return LeavesRepository(ref.read(dioClientProvider));
});

/// One page of a list, and how many entries there are in total.
typedef ListPage = ({List<Map<String, dynamic>> items, int total});

class LeavesRepository {
  LeavesRepository(this._dio);

  final Dio _dio;

  Future<List<Map<String, dynamic>>> getBalances(
      String employeeId, int year) async {
    final res = await _dio.get<Map<String, dynamic>>(
      '/leaves/balances/$employeeId',
      queryParameters: {'year': year},
    );
    final list = res.data?['data'] as List<dynamic>? ?? [];
    return list.cast<Map<String, dynamic>>();
  }

  /// Everyone's balances, for HR and admins.
  Future<ListPage> listBalances({
    required int year,
    String search = '',
    int page = 1,
  }) =>
      _getPage('/leaves/balances', {
        'year': year,
        if (search.isNotEmpty) 'search': search,
        'page': page,
      });

  Future<void> setAllowance({
    required String employeeId,
    required String leaveType,
    required int year,
    required num totalAllowed,
  }) async {
    await _dio.put<void>(
      '/leaves/balances/$employeeId',
      data: {
        'leaveType': leaveType,
        'year': year,
        'totalAllowed': totalAllowed
      },
    );
  }

  /// Returns how many people got the allowance; people who have one keep it.
  Future<int> setAllowanceForEveryone({
    required String leaveType,
    required int year,
    required num totalAllowed,
  }) async {
    final res = await _dio.put<Map<String, dynamic>>(
      '/leaves/balances',
      data: {
        'leaveType': leaveType,
        'year': year,
        'totalAllowed': totalAllowed
      },
    );
    return _data(res)['changed'] as int? ?? 0;
  }

  Future<ListPage> getLeaves({
    String? employeeId,
    String? status,
    bool cancelRequested = false,
    int page = 1,
  }) =>
      _getPage('/leaves', {
        if (employeeId != null) 'employeeId': employeeId,
        if (status != null) 'status': status,
        if (cancelRequested) 'cancelRequested': true,
        'page': page,
      });

  /// The leave with its history and the balance of its type.
  Future<Map<String, dynamic>> getLeave(String leaveId) async =>
      _data(await _dio.get<Map<String, dynamic>>('/leaves/$leaveId'));

  /// How many days a request would use. Only the server knows the days off.
  Future<Map<String, dynamic>> previewLeave({
    required String type,
    required String startDate,
    required String endDate,
    required bool isHalfDay,
  }) async =>
      _data(
        await _dio.post<Map<String, dynamic>>(
          '/leaves/preview',
          data: {
            'type': type,
            'startDate': startDate,
            'endDate': endDate,
            'isHalfDay': isHalfDay,
          },
        ),
      );

  /// Sending the same [requestKey] again never creates a second request.
  Future<void> applyLeave({
    required String type,
    required String startDate,
    required String endDate,
    required String? halfDaySession,
    required String reason,
    required String requestKey,
  }) async {
    await _dio.post<void>(
      '/leaves',
      data: {
        'type': type,
        'startDate': startDate,
        'endDate': endDate,
        'isHalfDay': halfDaySession != null,
        if (halfDaySession != null) 'halfDaySession': halfDaySession,
        'reason': reason,
      },
      options: Options(headers: {'x-idempotency-key': requestKey}),
    );
  }

  Future<Map<String, dynamic>> approveLeave(String leaveId,
          {String note = ''}) =>
      _change(leaveId, 'approve', {if (note.isNotEmpty) 'reviewNote': note});

  Future<Map<String, dynamic>> rejectLeave(String leaveId,
          {required String note}) =>
      _change(leaveId, 'reject', {'reviewNote': note});

  /// Withdraws a pending request. For own approved leave it only asks HR.
  Future<Map<String, dynamic>> cancelLeave(String leaveId,
          {String reason = ''}) =>
      _change(leaveId, 'cancel', {if (reason.isNotEmpty) 'reason': reason});

  Future<Map<String, dynamic>> keepLeave(String leaveId,
          {required String note}) =>
      _change(leaveId, 'decline-cancel', {'reviewNote': note});

  Future<Map<String, dynamic>> shortenLeave(
    String leaveId, {
    required String startDate,
    required String endDate,
    required String reason,
  }) =>
      _change(leaveId, 'shorten', {
        'startDate': startDate,
        'endDate': endDate,
        'reason': reason,
      });

  Future<Map<String, dynamic>> _change(
    String leaveId,
    String action,
    Map<String, dynamic> data,
  ) async =>
      _data(
        await _dio.patch<Map<String, dynamic>>('/leaves/$leaveId/$action',
            data: data),
      );

  Future<ListPage> _getPage(String path, Map<String, dynamic> query) async {
    final data = _data(
      await _dio.get<Map<String, dynamic>>(path, queryParameters: query),
    );
    final items =
        (data['items'] as List<dynamic>? ?? []).cast<Map<String, dynamic>>();
    final meta = data['meta'] as Map<String, dynamic>? ?? {};
    return (items: items, total: meta['total'] as int? ?? items.length);
  }

  Map<String, dynamic> _data(Response<Map<String, dynamic>> res) =>
      res.data?['data'] as Map<String, dynamic>? ?? {};
}
