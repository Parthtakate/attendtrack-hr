import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:attendtrack/core/network/dio_client.dart';
import 'package:attendtrack/features/hr/employees_repository.dart';
import 'package:attendtrack/features/supervisor/supervisor_my_team_screen.dart';

class _FakeEmployeesRepo extends EmployeesRepository {
  _FakeEmployeesRepo() : super(Dio());

  @override
  Future<EmployeePage> listEmployees({
    String? search,
    String? department,
    bool? isActive,
    int page = 1,
    int limit = EmployeesRepository.pageSize,
  }) async => (
        items: [
          {
            'id': 'emp-1',
            'name': 'Asha Verma',
            'employeeCode': 'EMP01',
            'department': 'Field',
            'isActive': true,
          },
        ],
        totalPages: 1,
      );
}

Dio _createMockSummaryDio() {
  final dio = Dio();
  dio.interceptors.add(
    InterceptorsWrapper(
      onRequest: (options, handler) {
        handler.resolve(
          Response<Map<String, dynamic>>(
            requestOptions: options,
            statusCode: 200,
            data: {
              'data': {
                'totalAssignedEmployees': 1,
                'presentToday': 1,
                'halfDayToday': 0,
                'absentToday': 0,
                'onLeaveToday': 0,
                'notCheckedIn': 0,
                'checkedOut': 0,
                'pendingFieldVisits': 2,
              },
            },
          ),
        );
      },
    ),
  );
  return dio;
}

void main() {
  testWidgets('SupervisorMyTeamScreen renders summary chips and team list',
      (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          employeesRepositoryProvider.overrideWithValue(_FakeEmployeesRepo()),
          dioClientProvider.overrideWithValue(_createMockSummaryDio()),
        ],
        child: const MaterialApp(home: SupervisorMyTeamScreen()),
      ),
    );

    await tester.pumpAndSettle();
    expect(find.text('Assigned: 1'), findsOneWidget);
    expect(find.text('Present: 1'), findsOneWidget);
    expect(find.text('Pending Visits: 2'), findsOneWidget);
    expect(find.text('Asha Verma'), findsOneWidget);
  });
}
