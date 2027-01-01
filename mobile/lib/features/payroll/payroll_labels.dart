import 'package:flutter/material.dart';
import '../leaves/leave_labels.dart';

/// Texts and small pieces that the payroll screens share.

String money(dynamic value) {
  final n = double.tryParse(value.toString());
  return n == null ? '${value ?? 0}' : n.toStringAsFixed(2);
}

String rateLabel(dynamic salaryType) =>
    salaryType == 'DAILY_WAGE' ? 'Daily Rate' : 'Monthly Salary';

/// Payrolls from before 2026-12-30 do not say what kind of salary it was. A daily wage has
/// the same amount in both fields there.
bool _isDailyWage(Map<String, dynamic> s) => s['salaryType'] == null
    ? money(s['monthlySalary']) == money(s['perDaySalary']) && s['workingDays'] != 1
    : s['salaryType'] == 'DAILY_WAGE';

/// The oldest payrolls have 0 for the day.
String _perDaySalary(Map<String, dynamic> s) {
  final stored = double.tryParse('${s['perDaySalary']}') ?? 0;
  if (stored > 0) return money(stored);
  final monthly = double.tryParse('${s['monthlySalary']}') ?? 0;
  final days = double.tryParse('${s['workingDays']}') ?? 0;
  return money(days > 0 ? monthly / days : 0);
}

/// Label and value of each line of a calculation, the same for HR and the employee.
List<(String, String)> salaryLines(Map<String, dynamic> s) {
  final isDaily = _isDailyWage(s);
  final periods = (s['salaryPeriods'] as List<dynamic>? ?? [])
      .cast<Map<String, dynamic>>();
  return [
    if (periods.length > 1)
      for (final p in periods)
        (
          '${rateLabel(p['salaryType'])} from ${p['from']}',
          'INR ${money(p['rate'])} • ${dayCount(p['employedDays'])} days',
        )
    else ...[
      (rateLabel(isDaily ? 'DAILY_WAGE' : null), 'INR ${money(s['monthlySalary'])}'),
      if (!isDaily) ('Per-Day Salary', 'INR ${_perDaySalary(s)}'),
    ],
    ('Total Working Days', dayCount(s['workingDays'])),
    // Only when it differs: after joining or before leaving during the month.
    if (s['employedDays'] != null && s['employedDays'] != s['workingDays'])
      ('Working Days Employed', dayCount(s['employedDays'])),
    ('Present Days', dayCount(s['presentDays'])),
    ('Paid Leave Days', dayCount(s['leaveDays'])),
    ('Unpaid Leave Days', dayCount(s['unpaidLeaveDays'])),
    ('Full-Day Absences', dayCount(s['absentDays'])),
    ('Half-Day Absences', dayCount(s['halfAbsentDays'])),
    // Payrolls from before 2026-12-30 only have the total.
    if (s['grossSalary'] != null) ...[
      ('Salary Before Deductions', 'INR ${money(s['grossSalary'])}'),
      ('Absence Deduction', 'INR ${money(s['absenceDeduction'])}'),
      ('Unpaid Leave Deduction', 'INR ${money(s['unpaidLeaveDeduction'])}'),
    ],
    ('Total Deduction', 'INR ${money(s['deductionAmount'])}'),
  ];
}

final _englishName = RegExp(
  r"^(?=.*\p{Script=Latin})[\p{Script=Latin}\p{Script=Inherited} .,'’()-]+$",
  unicode: true,
);

/// What is wrong with an English name, or null. It may stay empty.
String? englishNameError(String name) =>
    name.trim().isEmpty || _englishName.hasMatch(name.trim())
        ? null
        : 'Write the English name in English letters.';

/// The field for the name in payroll. The original name stays as it is.
class EnglishNameField extends StatelessWidget {
  const EnglishNameField({super.key, required this.controller, this.errorText});

  final TextEditingController controller;
  final String? errorText;

  @override
  Widget build(BuildContext context) => TextField(
        controller: controller,
        maxLength: 100,
        decoration: InputDecoration(
          labelText: 'English Name',
          helperText: 'For payroll and payslips',
          errorText: errorText,
          counterText: '',
        ),
      );
}

/// Tells HR that a saved change does not reach a payroll that is already finalized.
Future<void> showPayrollFinalizedNotice(
  BuildContext context,
  Map<String, dynamic> result,
) async {
  final months =
      (result['finalizedPayrollMonths'] as List<dynamic>? ?? []).join(', ');
  if (months.isEmpty || !context.mounted) return;
  await showDialog<void>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: const Text('Payroll Already Finalized'),
      content: Text(
        'The payroll of $months does not include this change. '
        'An admin can generate a correction draft for that month.',
      ),
      actions: [
        FilledButton(
          onPressed: () => Navigator.pop(ctx),
          child: const Text('OK'),
        ),
      ],
    ),
  );
}
