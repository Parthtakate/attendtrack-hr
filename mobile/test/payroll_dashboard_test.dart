import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:attendtrack/features/payroll/payroll_dashboard_screen.dart';
import 'package:attendtrack/features/payroll/payroll_labels.dart';
import 'package:attendtrack/features/payroll/payroll_repository.dart';

Map<String, dynamic> _row(String name, {Map<String, dynamic> extra = const {}}) => {
      'employeeId': 'emp-$name',
      'employee': {'name': name, 'employeeCode': 'EMP-1', 'department': 'Field'},
      'salaryType': 'MONTHLY_FIXED',
      'monthlySalary': '24000',
      'perDaySalary': '1000',
      'workingDays': 24,
      'employedDays': 24,
      'presentDays': 20.5,
      'absentDays': 1,
      'halfAbsentDays': 1,
      'leaveDays': 1,
      'unpaidLeaveDays': 1,
      'grossSalary': '24000',
      'absenceDeduction': '1500',
      'unpaidLeaveDeduction': '1000',
      'deductionAmount': '2500',
      'netPayable': '21500',
      'salaryPeriods': [<String, dynamic>{}],
      'notes': <String>[],
      ...extra,
    };

Map<String, dynamic> _batch({Map<String, dynamic> extra = const {}}) => {
      'id': 'b-1',
      'month': 11,
      'year': 2026,
      'version': 1,
      'status': 'DRAFT',
      'snapshots': [_row('राहुल शर्मा')],
      'excludedEmployees': <dynamic>[],
      'changedEmployees': <dynamic>[],
      'problems': <dynamic>[],
      ...extra,
    };

class _FakePayroll extends PayrollRepository {
  _FakePayroll([this.batch]) : super(Dio());

  Map<String, dynamic>? batch;

  /// Further batches shown in the history list.
  List<Map<String, dynamic>> more = [];
  Object? openError;
  Completer<void>? finalizing;
  final finalized = <String>[];
  (int, int)? workingDaysOf;

  @override
  Future<List<Map<String, dynamic>>> listBatches() async =>
      [if (batch != null) batch!, ...more];

  @override
  Future<Map<String, dynamic>> getMonthWorkingDays({
    required int month,
    required int year,
  }) async {
    workingDaysOf = (month, year);
    return {'workingDays': 24};
  }

  @override
  Future<Map<String, dynamic>> getBatch(String batchId) async {
    if (openError != null) throw openError!;
    return batch!;
  }

  @override
  Future<void> finalizeBatch(String batchId) async {
    finalized.add(batchId);
    await finalizing?.future;
    batch = {...batch!, 'status': 'FINALIZED'};
  }
}

void main() {
  Future<void> open(WidgetTester tester, _FakePayroll payroll) async {
    tester.view.physicalSize = const Size(2400, 9000);
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [payrollRepositoryProvider.overrideWithValue(payroll)],
        child: const MaterialApp(home: PayrollDashboardScreen()),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> tap(WidgetTester tester, Finder finder) async {
    await tester.tap(finder);
    await tester.pumpAndSettle();
  }

  String valueOf(WidgetTester tester, String label) {
    final row = find.ancestor(of: find.text(label), matching: find.byType(Row)).first;
    final texts = tester.widgetList<Text>(
      find.descendant(of: row, matching: find.byType(Text)),
    );
    return texts.last.data!;
  }

  testWidgets('shows an empty state and starts with the last month', (tester) async {
    final payroll = _FakePayroll();
    await open(tester, payroll);
    expect(find.text('No payroll batches generated yet.'), findsOneWidget);
    final last = DateTime(DateTime.now().year, DateTime.now().month - 1);
    expect(payroll.workingDaysOf, (last.month, last.year));
  });

  testWidgets('shows names and every part of the calculation', (tester) async {
    await open(tester, _FakePayroll(_batch()));
    await tap(tester, find.text('11/2026 (v1)'));

    expect(find.text('राहुल शर्मा (EMP-1)'), findsOneWidget);
    final expected = {
      'Monthly Salary': 'INR 24000.00',
      'Per-Day Salary': 'INR 1000.00',
      'Total Working Days': '24',
      'Present Days': '20.5',
      'Paid Leave Days': '1',
      'Unpaid Leave Days': '1',
      'Full-Day Absences': '1',
      'Half-Day Absences': '1',
      'Salary Before Deductions': 'INR 24000.00',
      'Absence Deduction': 'INR 1500.00',
      'Unpaid Leave Deduction': 'INR 1000.00',
      'Total Deduction': 'INR 2500.00',
      'Net Payable': 'INR 21500.00',
    };
    for (final entry in expected.entries) {
      expect(valueOf(tester, entry.key), entry.value, reason: entry.key);
    }
    expect(find.text('Working Days Employed'), findsNothing);
  });

  testWidgets('shows a raise, a part of a month, notes and who is left out', (tester) async {
    await open(
      tester,
      _FakePayroll(_batch(extra: {
        'snapshots': [
          _row('Asha', extra: {
            'employedDays': 20,
            'notes': ['No check-out on 2026-11-03'],
            'salaryPeriods': [
              {'from': '2026-11-06', 'salaryType': 'MONTHLY_FIXED', 'rate': 24000, 'employedDays': 8},
              {'from': '2026-11-16', 'salaryType': 'DAILY_WAGE', 'rate': 900, 'employedDays': 12},
            ],
          }),
        ],
        'excludedEmployees': [
          {'name': 'Ravi', 'employeeCode': null, 'reason': 'Joins on 2026-12-01'},
        ],
      })),
    );
    await tap(tester, find.text('11/2026 (v1)'));
    expect(valueOf(tester, 'Monthly Salary from 2026-11-06'), 'INR 24000.00 • 8 days');
    expect(valueOf(tester, 'Daily Rate from 2026-11-16'), 'INR 900.00 • 12 days');
    expect(valueOf(tester, 'Working Days Employed'), '20');
    expect(find.text('No check-out on 2026-11-03.'), findsOneWidget);
    expect(find.text('Ravi (--): Joins on 2026-12-01'), findsOneWidget);
  });

  testWidgets('shows payrolls from before the change', (tester) async {
    await open(
      tester,
      _FakePayroll(_batch(extra: {
        'status': 'FINALIZED',
        'excludedEmployees': null,
        'snapshots': [
          _row('Asha', extra: {
            for (final key in [
              'salaryType',
              'employedDays',
              'grossSalary',
              'absenceDeduction',
              'unpaidLeaveDeduction',
              'salaryPeriods',
            ])
              key: null,
          }),
        ],
      })),
    );
    await tap(tester, find.text('11/2026 (v1)'));
    expect(valueOf(tester, 'Total Deduction'), 'INR 2500.00');
    expect(find.text('Salary Before Deductions'), findsNothing);
    expect(valueOf(tester, 'Per-Day Salary'), 'INR 1000.00');
  });

  test('recognizes old daily wages and fills in a missing day rate', () {
    final old = {'salaryType': null, 'salaryPeriods': null, 'workingDays': 25};
    expect(
      salaryLines({...old, 'monthlySalary': '800', 'perDaySalary': '800'}).first,
      ('Daily Rate', 'INR 800.00'),
    );
    final monthly = salaryLines({...old, 'monthlySalary': '25000', 'perDaySalary': '0'});
    expect(monthly.take(2), [
      ('Monthly Salary', 'INR 25000.00'),
      ('Per-Day Salary', 'INR 1000.00'),
    ]);
  });

  testWidgets('an outdated draft has no Finalize button', (tester) async {
    final payroll = _FakePayroll(_batch())
      ..more = [
        _batch(extra: {'id': 'b-2', 'version': 2, 'status': 'FINALIZED'}),
        _batch(extra: {'id': 'b-3', 'month': 12, 'version': 1}),
      ];
    await open(tester, payroll);
    // 11/2026 v1 is outdated (v2 exists); the 12/2026 draft is the newest of its month.
    expect(find.text('Outdated'), findsOneWidget);
    expect(find.text('Finalize'), findsOneWidget);
  });

  testWidgets('asks before finalizing, and sends it once', (tester) async {
    final payroll = _FakePayroll(_batch())..finalizing = Completer();
    await open(tester, payroll);
    await tap(tester, find.text('Finalize'));
    expect(find.text('Finalize Payroll 11/2026 (v1)?'), findsOneWidget);
    expect(
      find.textContaining('Employees: 1\nNot in this payroll: 0\nTotal net payable: INR 21500.00'),
      findsOneWidget,
    );
    await tap(tester, find.text('Cancel'));
    expect(payroll.finalized, isEmpty);

    await tap(tester, find.text('Finalize'));
    await tester.tap(find.widgetWithText(FilledButton, 'Finalize'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Finalize'), warnIfMissed: false);
    await tester.pump();
    payroll.finalizing!.complete();
    await tester.pumpAndSettle();
    expect(payroll.finalized, ['b-1']);
    expect(find.text('Payroll finalized.'), findsOneWidget);
    expect(find.text('Status: FINALIZED'), findsOneWidget);
    expect(find.text('Finalize'), findsNothing);
  });

  testWidgets('says why a draft cannot be finalized', (tester) async {
    final payroll = _FakePayroll(_batch(extra: {
      'problems': [
        {'code': 'PAYROLL_MONTH_NOT_OVER', 'message': 'This month is not over yet'},
        {'code': 'PAYROLL_DRAFT_OUTDATED', 'message': 'Generate a new draft'},
      ],
    }));
    await open(tester, payroll);
    await tap(tester, find.text('Finalize'));
    expect(find.text('Cannot Finalize'), findsOneWidget);
    expect(find.text('This month is not over yet.\n\nGenerate a new draft.'), findsOneWidget);
    await tap(tester, find.text('OK'));
    expect(payroll.finalized, isEmpty);
    expect(find.text('Cannot be finalized'), findsOneWidget);
  });

  testWidgets('warns when something changed after finalizing', (tester) async {
    await open(
      tester,
      _FakePayroll(_batch(extra: {
        'status': 'FINALIZED',
        'correctsBatchId': 'b-0',
        'changedEmployees': [
          {'name': 'राहुल शर्मा', 'employeeCode': 'EMP-1', 'netPayable': 21000},
        ],
      })),
    );
    expect(find.text('Status: FINALIZED • Correction'), findsOneWidget);
    await tap(tester, find.text('11/2026 (v1)'));
    expect(find.text('Changed since this payroll was finalized'), findsOneWidget);
    expect(find.textContaining('राहुल शर्मा (EMP-1): now INR 21000.00'), findsOneWidget);
  });

  testWidgets('shows a message when a batch cannot be opened', (tester) async {
    final payroll = _FakePayroll(_batch())..openError = Exception('broken');
    await open(tester, payroll);
    await tap(tester, find.text('11/2026 (v1)'));
    expect(find.text('Something went wrong. Please try again.'), findsOneWidget);
    await tap(tester, find.text('Finalize'));
    expect(payroll.finalized, isEmpty);
  });
}
