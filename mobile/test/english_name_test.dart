import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:attendtrack/features/admin/admin_repository.dart';
import 'package:attendtrack/features/admin/admin_user_management_screen.dart';
import 'package:attendtrack/features/hr/employees_repository.dart';
import 'package:attendtrack/features/hr/hr_employee_details_screen.dart';
import 'package:attendtrack/features/payroll/payroll_dashboard_screen.dart';
import 'package:attendtrack/features/payroll/payroll_labels.dart';
import 'package:attendtrack/features/payroll/payroll_repository.dart';

class _FakeEmployees extends EmployeesRepository {
  _FakeEmployees() : super(Dio());

  final employee = <String, dynamic>{
    'id': 'emp-1',
    'name': 'राहुल शर्मा',
    'englishName': null,
    'employeeCode': 'EMP-1',
    'role': 'EMPLOYEE',
    'phone': '+91',
    'isActive': true,
  };

  @override
  Future<Map<String, dynamic>> getEmployee(String id) async => {...employee};

  @override
  Future<EmployeePage> listEmployees({
    String? search,
    String? department,
    bool? isActive,
    int page = 1,
    int limit = EmployeesRepository.pageSize,
  }) async =>
      (items: [employee], totalPages: 1);

  @override
  Future<Map<String, dynamic>> updateEmployee(
    String id,
    Map<String, dynamic> payload,
  ) async {
    employee.addAll(payload);
    return {'finalizedPayrollMonths': <String>[]};
  }
}

class _FakeAdmin extends AdminRepository {
  _FakeAdmin() : super(Dio());

  final sent = <Map<String, dynamic>>[];

  @override
  Future<void> updateEmployee(String id, Map<String, dynamic> payload) async =>
      sent.add(payload);

  @override
  Future<void> createEmployee(Map<String, dynamic> payload) async => sent.add(payload);
}

class _FakePayroll extends PayrollRepository {
  _FakePayroll() : super(Dio());

  @override
  Future<List<Map<String, dynamic>>> listBatches() async => [
        {'id': 'b1', 'month': 11, 'year': 2026, 'version': 1, 'status': 'DRAFT'},
      ];

  @override
  Future<Map<String, dynamic>> getBatch(String batchId) async => {
        ...(await listBatches()).first,
        'isMonthOver': true,
        'snapshots': [
          {
            'employeeId': 'emp-1',
            'employee': {'name': 'Rahul Sharma', 'employeeCode': 'EMP-1'},
            'netPayable': '24000',
          },
          {
            'employeeId': 'emp-2',
            'employee': {'name': 'English name missing', 'employeeCode': 'EMP-2'},
            'netPayable': '24000',
            'notes': ['There is no payslip without an English name'],
          },
        ],
        'excludedEmployees': <Map<String, dynamic>>[],
        'changedEmployees': <Map<String, dynamic>>[],
        'problems': [
          {'code': 'PAYROLL_ENGLISH_NAME_MISSING', 'message': 'Missing English names: 1'},
        ],
      };
}

void main() {
  Future<void> open(WidgetTester tester, Widget screen, List<Override> overrides) async {
    tester.view.physicalSize = const Size(1080, 4800);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      ProviderScope(overrides: overrides, child: MaterialApp(home: screen)),
    );
    await tester.pumpAndSettle();
  }

  final field = find.widgetWithText(TextField, 'English Name');

  test('accepts English letters or nothing', () {
    for (final name in ['', 'Rahul Sharma', "Mary-Ann D'Souza", 'Zoë']) {
      expect(englishNameError(name), isNull, reason: name);
    }
    for (final name in ['राहुल', 'Rahul शर्मा', '????', 'Rahul 2']) {
      expect(englishNameError(name), isNotNull, reason: name);
    }
  });

  testWidgets('HR enters the English name; the original name stays', (tester) async {
    final employees = _FakeEmployees();
    await open(tester, const HrEmployeeDetailsScreen(employeeId: 'emp-1'), [
      employeesRepositoryProvider.overrideWithValue(employees),
    ]);
    await tester.tap(find.byTooltip('Edit English name'));
    await tester.pumpAndSettle();
    await tester.enterText(field, 'राहुल');
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(find.text('Write the English name in English letters.'), findsOneWidget);
    expect(employees.employee['englishName'], isNull);

    await tester.enterText(field, ' Rahul Sharma ');
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(find.text('Rahul Sharma'), findsOneWidget);
    expect(find.text('राहुल शर्मा'), findsOneWidget);
    expect(find.text('English name updated'), findsOneWidget);
  });

  testWidgets('an admin corrects it, and enters it for a new employee', (tester) async {
    final admin = _FakeAdmin();
    await open(tester, const AdminUserManagementScreen(currentUserId: 'admin-1'), [
      employeesRepositoryProvider.overrideWithValue(_FakeEmployees()),
      adminRepositoryProvider.overrideWithValue(admin),
    ]);
    await tester.tap(find.byType(PopupMenuButton<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Edit Employee'));
    await tester.pumpAndSettle();
    await tester.enterText(field, 'Rahul Sharma');
    await tester.tap(find.text('Save'));
    await tester.pumpAndSettle();
    expect(admin.sent.single, containsPair('name', 'राहुल शर्मा'));
    expect(admin.sent.single, containsPair('englishName', 'Rahul Sharma'));

    await tester.tap(find.text('Create User'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Name'), 'अमित कुमार');
    await tester.enterText(field, 'Amit Kumar');
    await tester.enterText(find.widgetWithText(TextField, 'Phone'), '+918000000001');
    await tester.enterText(
      find.widgetWithText(TextField, 'Temp Password (min 10 characters)'),
      'temporary-1',
    );
    await tester.tap(find.text('Create'));
    await tester.pumpAndSettle();
    expect(admin.sent.last, containsPair('englishName', 'Amit Kumar'));
  });

  testWidgets('payroll shows English names and who has none', (tester) async {
    await open(tester, const PayrollDashboardScreen(), [
      payrollRepositoryProvider.overrideWithValue(_FakePayroll()),
    ]);
    await tester.tap(find.text('11/2026 (v1)'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Rahul Sharma (EMP-1)'), findsOneWidget);
    expect(find.textContaining('English name missing (EMP-2)'), findsOneWidget);
    expect(find.textContaining('There is no payslip without an English name'), findsOneWidget);
    expect(find.textContaining(RegExp(r'[\u0900-\u097F]')), findsNothing);
  });
}
