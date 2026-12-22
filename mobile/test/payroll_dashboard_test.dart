import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:attendtrack/features/payroll/payroll_dashboard_screen.dart';
import 'package:attendtrack/features/payroll/payroll_repository.dart';

class _FakeEmptyPayrollRepository extends PayrollRepository {
  _FakeEmptyPayrollRepository() : super(Dio());

  @override
  Future<List<Map<String, dynamic>>> listBatches() async => [];
}

void main() {
  testWidgets('PayrollDashboardScreen shows empty state when no batches exist',
      (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          payrollRepositoryProvider
              .overrideWithValue(_FakeEmptyPayrollRepository()),
        ],
        child: const MaterialApp(
          home: PayrollDashboardScreen(),
        ),
      ),
    );

    await tester.pumpAndSettle();
    expect(find.text('No payroll batches generated yet.'), findsOneWidget);
  });
}
