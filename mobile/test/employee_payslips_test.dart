import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:attendtrack/features/payroll/employee_payslips_screen.dart';
import 'package:attendtrack/features/payroll/payroll_repository.dart';

class _FakePayrollRepository extends PayrollRepository {
  _FakePayrollRepository([this.payslips]) : super(Dio());

  final List<Map<String, dynamic>>? payslips;

  @override
  Future<List<Map<String, dynamic>>> getEmployeePayslips(String employeeId) async =>
      payslips ?? (throw Exception('Network error'));
}

Map<String, dynamic> _payslip(int version, {required bool isReplaced}) => {
      'batch': {'id': 'b-$version', 'month': 11, 'year': 2026, 'version': version},
      'isReplaced': isReplaced,
      'salaryType': 'MONTHLY_FIXED',
      'monthlySalary': '24000',
      'perDaySalary': '1000',
      'workingDays': 24,
      'employedDays': 24,
      'presentDays': 23,
      'absentDays': 1,
      'halfAbsentDays': 0,
      'leaveDays': 0,
      'unpaidLeaveDays': 0,
      'grossSalary': '24000',
      'absenceDeduction': '1000',
      'unpaidLeaveDeduction': '0',
      'deductionAmount': '1000',
      'netPayable': '23000',
    };

void main() {
  Future<void> open(WidgetTester tester, _FakePayrollRepository payroll) async {
    tester.view.physicalSize = const Size(2400, 9000);
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [payrollRepositoryProvider.overrideWithValue(payroll)],
        child: const MaterialApp(home: EmployeePayslipsScreen(employeeId: 'emp-1')),
      ),
    );
    await tester.pumpAndSettle();
  }

  testWidgets('EmployeePayslipsScreen shows error state and Retry on failure',
      (tester) async {
    await open(tester, _FakePayrollRepository());
    expect(find.text('Something went wrong. Please try again.'), findsOneWidget);
    expect(find.textContaining('Exception'), findsNothing);
    expect(find.text('Retry'), findsOneWidget);
  });

  testWidgets('marks a payslip that a correction has replaced', (tester) async {
    await open(
      tester,
      _FakePayrollRepository([
        _payslip(2, isReplaced: false),
        _payslip(1, isReplaced: true),
      ]),
    );
    expect(find.textContaining('Net Payable: INR 23000.00'), findsNWidgets(2));
    expect(find.textContaining('Replaced by a later correction'), findsOneWidget);

    await tester.tap(find.textContaining('Replaced by a later correction'));
    await tester.pumpAndSettle();
    expect(find.text('Replaced by a later correction'), findsOneWidget);
    expect(find.text('Absence Deduction'), findsOneWidget);
    expect(find.text('Unpaid Leave Deduction'), findsOneWidget);
  });
}
