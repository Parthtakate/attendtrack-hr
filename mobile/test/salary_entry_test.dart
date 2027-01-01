import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:attendtrack/features/admin/admin_repository.dart';
import 'package:attendtrack/features/admin/admin_user_management_screen.dart';
import 'package:attendtrack/features/hr/employees_repository.dart';

class _FakeEmployees extends EmployeesRepository {
  _FakeEmployees() : super(Dio());

  @override
  Future<EmployeePage> listEmployees({
    String? search,
    String? department,
    bool? isActive,
    int page = 1,
    int limit = EmployeesRepository.pageSize,
  }) async => (
        items: [
          {'id': 'emp-1', 'name': 'Ravi', 'role': 'EMPLOYEE', 'phone': '+91', 'isActive': true},
        ],
        totalPages: 1,
      );
}

class _FakeAdmin extends AdminRepository {
  _FakeAdmin() : super(Dio());

  final sent = <Map<String, dynamic>>[];
  bool isDateTaken = true;

  @override
  Future<Map<String, dynamic>> createSalaryConfig(
    String employeeId,
    Map<String, dynamic> payload,
  ) async {
    sent.add(payload);
    if (isDateTaken && payload['replaceExisting'] != true) {
      final request = RequestOptions();
      throw DioException.badResponse(
        statusCode: 409,
        requestOptions: request,
        response: Response(
          requestOptions: request,
          statusCode: 409,
          data: {
            'error': {'code': 'SALARY_DATE_TAKEN', 'message': 'There is already one'},
          },
        ),
      );
    }
    return {
      'finalizedPayrollMonths': ['2026-11'],
    };
  }
}

void main() {
  Future<_FakeAdmin> enterSalary(WidgetTester tester) async {
    final admin = _FakeAdmin();
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          employeesRepositoryProvider.overrideWithValue(_FakeEmployees()),
          adminRepositoryProvider.overrideWithValue(admin),
        ],
        child: const MaterialApp(
          home: AdminUserManagementScreen(currentUserId: 'admin-1'),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byType(PopupMenuButton<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Configure Salary'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Monthly Salary'), '24000');
    await tester.enterText(
      find.widgetWithText(TextField, 'Effective From (YYYY-MM-DD)'),
      '2026-11-01',
    );
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    return admin;
  }

  testWidgets('asks before replacing the salary entry of the same date', (tester) async {
    final admin = await enterSalary(tester);
    expect(find.text('Salary Already Set'), findsOneWidget);
    expect(find.textContaining('a salary entry from 2026-11-01'), findsOneWidget);
    await tester.tap(find.text('Replace'));
    await tester.pumpAndSettle();
    expect(admin.sent.map((p) => p['replaceExisting']), [null, true]);
    expect(admin.sent.last['monthlySalary'], 24000);
    expect(find.text('Salary configuration saved.'), findsOneWidget);
    expect(find.textContaining('The payroll of 2026-11 does not include'), findsOneWidget);
  });

  testWidgets('keeps the old entry on Cancel', (tester) async {
    final admin = await enterSalary(tester);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(admin.sent, hasLength(1));
    expect(find.text('Salary configuration saved.'), findsNothing);
  });
}
