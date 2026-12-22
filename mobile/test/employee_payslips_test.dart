import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:attendtrack/features/payroll/employee_payslips_screen.dart';
import 'package:attendtrack/features/payroll/payroll_repository.dart';

class _FailingPayrollRepository extends PayrollRepository {
  _FailingPayrollRepository() : super(Dio());

  @override
  Future<List<Map<String, dynamic>>> getEmployeePayslips(String employeeId) async {
    throw Exception('Network error');
  }
}

void main() {
  testWidgets('EmployeePayslipsScreen shows error state and Retry on failure',
      (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          payrollRepositoryProvider
              .overrideWithValue(_FailingPayrollRepository()),
        ],
        child: const MaterialApp(
          home: EmployeePayslipsScreen(employeeId: 'emp-1'),
        ),
      ),
    );

    await tester.pumpAndSettle();
    expect(find.textContaining('Failed to load payslips'), findsOneWidget);
    expect(find.text('Retry'), findsOneWidget);
  });
}
