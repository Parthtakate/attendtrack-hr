import 'package:attendtrack/core/network/dio_client.dart';
import 'package:attendtrack/features/admin/admin_user_management_screen.dart';
import 'package:attendtrack/features/attendance/attendance_repository.dart';
import 'package:attendtrack/features/hr/employees_repository.dart';
import 'package:attendtrack/features/hr/hr_attendance_overview_screen.dart';
import 'package:attendtrack/features/hr/hr_employee_details_screen.dart';
import 'package:attendtrack/features/hr/hr_employee_list_screen.dart';
import 'package:attendtrack/features/supervisor/supervisor_my_team_screen.dart';
import 'package:attendtrack/features/supervisor/supervisor_team_attendance_screen.dart';
import 'package:attendtrack/shared/ist_time.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

/// Two pages of one employee each.
class _PagedEmployees extends EmployeesRepository {
  _PagedEmployees() : super(Dio());

  final requested = <(int page, int limit)>[];

  @override
  Future<EmployeePage> listEmployees({
    String? search,
    String? department,
    bool? isActive,
    int page = 1,
    int limit = EmployeesRepository.pageSize,
  }) async {
    requested.add((page, limit));
    final name = page == 1 ? 'Asha Verma' : 'Bharat Singh';
    return (
      items: [
        {
          'id': 'emp-$page',
          'name': name,
          'employeeCode': 'EMP-$page',
          'role': 'EMPLOYEE',
          'phone': '+91',
          'department': 'Field',
          'isActive': true,
        },
      ],
      totalPages: 2,
    );
  }
}

class _OneEmployee extends EmployeesRepository {
  _OneEmployee() : super(Dio());

  final employee = <String, dynamic>{
    'id': 'emp-1',
    'name': 'Ravi',
    'employeeCode': 'EMP-1',
    'role': 'EMPLOYEE',
    'phone': '+91',
    'isActive': true,
    'geofenceExempt': false,
  };
  final sent = <Map<String, dynamic>>[];

  @override
  Future<Map<String, dynamic>> getEmployee(String id) async => {...employee};

  @override
  Future<Map<String, dynamic>> updateEmployee(
    String id,
    Map<String, dynamic> payload,
  ) async {
    sent.add(payload);
    employee.addAll(payload);
    return {};
  }
}

class _RecordingAttendance extends AttendanceRepository {
  _RecordingAttendance() : super(Dio());

  String? date;
  int? month;
  int? limit;

  @override
  Future<List<Map<String, dynamic>>> getAttendanceHistory({
    String? employeeId,
    int? month,
    int? year,
    String? date,
    int page = 1,
    int limit = 31,
  }) async {
    this.date = date;
    this.month = month;
    this.limit = limit;
    return [];
  }
}

/// Answers the supervisor summary and records the employees query.
Dio _mockDio(List<RequestOptions> sent, {int totalPages = 1}) {
  final dio = Dio();
  dio.interceptors.add(
    InterceptorsWrapper(
      onRequest: (options, handler) {
        sent.add(options);
        handler.resolve(
          Response<Map<String, dynamic>>(
            requestOptions: options,
            statusCode: 200,
            data: {
              'success': true,
              'data': {
                'items': [
                  {'id': 'e-1', 'name': 'Asha', 'role': 'EMPLOYEE'},
                ],
                'meta': {'total': 150, 'page': 1, 'limit': 100, 'totalPages': totalPages},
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
  test('the repository asks for 100 at a time and reads the page count', () async {
    final sent = <RequestOptions>[];
    final page = await EmployeesRepository(_mockDio(sent, totalPages: 2))
        .listEmployees(search: 'as');
    expect(sent.single.path, '/employees');
    expect(sent.single.queryParameters, {'search': 'as', 'page': 1, 'limit': 100});
    expect(page.items.single['name'], 'Asha');
    expect(page.totalPages, 2);
  });

  const listScreens = <String, Widget>{
    'Employees': HrEmployeeListScreen(),
    'Admin User Management': AdminUserManagementScreen(currentUserId: 'admin-1'),
    'My Team': SupervisorMyTeamScreen(),
  };
  listScreens.forEach((title, screen) {
    testWidgets('$title shows more when there is another page', (tester) async {
      final employees = _PagedEmployees();
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            employeesRepositoryProvider.overrideWithValue(employees),
            dioClientProvider.overrideWithValue(_mockDio([])),
          ],
          child: MaterialApp(home: screen),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text(title), findsOneWidget);
      expect(find.textContaining('Asha Verma'), findsOneWidget);
      expect(find.textContaining('Bharat Singh'), findsNothing);
      expect(employees.requested, [(1, 100)]);

      await tester.tap(find.text('Show More'));
      await tester.pumpAndSettle();

      expect(find.textContaining('Asha Verma'), findsOneWidget);
      expect(find.textContaining('Bharat Singh'), findsOneWidget);
      expect(employees.requested, [(1, 100), (2, 100)]);
      expect(find.text('Show More'), findsNothing);
    });
  });

  testWidgets('HR can mark an employee as field staff', (tester) async {
    final employees = _OneEmployee();
    await tester.pumpWidget(
      ProviderScope(
        overrides: [employeesRepositoryProvider.overrideWithValue(employees)],
        child: const MaterialApp(
          home: HrEmployeeDetailsScreen(employeeId: 'emp-1'),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Can check in anywhere (field staff)'), findsOneWidget);
    expect(find.text('Check-in is accepted only at an office location.'), findsOneWidget);

    await tester.tap(find.byType(Switch));
    await tester.pumpAndSettle();

    expect(employees.sent, [
      {'geofenceExempt': true},
    ]);
    expect(find.text('Check-in is accepted at any location.'), findsOneWidget);
    expect(find.text('Can now check in anywhere.'), findsOneWidget);
  });

  const overviewScreens = <String, Widget>{
    'HR Attendance Overview': HrAttendanceOverviewScreen(),
    'Team Attendance': SupervisorTeamAttendanceScreen(),
  };
  overviewScreens.forEach((title, screen) {
    testWidgets('$title shows today in India, everyone on one page', (tester) async {
      final attendance = _RecordingAttendance();
      await tester.pumpWidget(
        ProviderScope(
          overrides: [attendanceRepositoryProvider.overrideWithValue(attendance)],
          child: MaterialApp(home: screen),
        ),
      );
      await tester.pumpAndSettle();

      final today = istDateString();
      expect(attendance.date, today);
      expect(attendance.month, isNull);
      expect(attendance.limit, 100);
      expect(find.text('Today, $today'), findsOneWidget);
    });
  });
}
