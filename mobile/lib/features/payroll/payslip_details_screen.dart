import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';
import 'payroll_repository.dart';

class PayslipDetailsScreen extends ConsumerStatefulWidget {
  const PayslipDetailsScreen({
    super.key,
    required this.employeeId,
    required this.snapshot,
  });

  final String employeeId;
  final Map<String, dynamic> snapshot;

  @override
  ConsumerState<PayslipDetailsScreen> createState() =>
      _PayslipDetailsScreenState();
}

class _PayslipDetailsScreenState extends ConsumerState<PayslipDetailsScreen> {
  bool _isOpening = false;
  String? _error;

  String _money(dynamic value) {
    final n = double.tryParse(value.toString());
    return n == null ? '${value ?? 0}' : n.toStringAsFixed(2);
  }

  String _count(dynamic value) => '${value ?? 0}';

  String _workingDayNote(Map<String, dynamic> s) {
    final b = s['workingDayBreakdown'];
    if (b is! Map) return 'Calculated from holiday calendar';
    return 'Calendar ${b['calendarDays'] ?? 0} - weekly offs '
        '${b['weeklyOffCount'] ?? 0} - holidays '
        '${(b['indiaHolidayCount'] ?? 0) + (b['companyHolidayCount'] ?? 0)}';
  }

  String _perDaySalary(Map<String, dynamic> s) {
    final stored = double.tryParse((s['perDaySalary'] ?? '').toString());
    if (stored != null && stored > 0) return stored.toStringAsFixed(2);
    final monthly = double.tryParse(s['monthlySalary'].toString()) ?? 0;
    final days = double.tryParse(s['workingDays'].toString()) ?? 0;
    return days > 0 ? (monthly / days).toStringAsFixed(2) : '0.00';
  }

  Future<void> _openPdf() async {
    if (_isOpening) return;
    setState(() {
      _isOpening = true;
      _error = null;
    });
    try {
      final batch = widget.snapshot['batch'] as Map<String, dynamic>;
      final url = await ref
          .read(payrollRepositoryProvider)
          .getPayslipSignedUrl(batch['id'] as String, widget.employeeId);
      final launched = await launchUrl(
        Uri.parse(url),
        mode: LaunchMode.externalApplication,
      );
      if (!launched && mounted) {
        setState(() => _error = 'Could not open PDF viewer.');
      }
    } catch (e) {
      if (mounted) {
        setState(() => _error = 'Failed to load signed payslip URL: $e');
      }
    } finally {
      if (mounted) setState(() => _isOpening = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.snapshot;
    final batch = s['batch'] as Map<String, dynamic>;

    return Scaffold(
      appBar: AppBar(
        title: Text('Payslip ${batch['month']}/${batch['year']} (v${batch['version']})'),
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: Column(
              children: [
                ListTile(
                  title: const Text('Monthly Salary'),
                  trailing: Text('INR ${_money(s['monthlySalary'])}'),
                ),
                ListTile(
                  title: const Text('Total Working Days'),
                  trailing: Text(_count(s['workingDays'])),
                ),
                ListTile(
                  title: const Text('Per-Day Salary'),
                  trailing: Text('INR ${_perDaySalary(s)}'),
                ),
                ListTile(
                  title: const Text('Working-day breakdown'),
                  subtitle: Text(_workingDayNote(s)),
                  trailing: Text(_count(s['workingDays'])),
                ),
                if (s['holidayCalendarVersion'] != null)
                  ListTile(
                    title: const Text('Holiday calendar version'),
                    trailing: Text('${s['holidayCalendarVersion']}'),
                  ),
                ListTile(
                  title: const Text('Present Days'),
                  trailing: Text(_count(s['presentDays'])),
                ),
                ListTile(
                  title: const Text('Full-Day Absences'),
                  trailing: Text(_count(s['absentDays'])),
                ),
                ListTile(
                  title: const Text('Half-Day Absences'),
                  trailing: Text(_count(s['halfAbsentDays'])),
                ),
                ListTile(
                  title: const Text('Paid Leave Days'),
                  trailing: Text(_count(s['leaveDays'])),
                ),
                ListTile(
                  title: const Text('Unpaid Leave Days'),
                  trailing: Text(_money(s['unpaidLeaveDays'])),
                ),
                ListTile(
                  title: const Text('Total Deduction'),
                  trailing: Text('INR ${_money(s['deductionAmount'])}'),
                ),
                const Divider(),
                ListTile(
                  title: const Text(
                    'Net Payable',
                    style: TextStyle(fontWeight: FontWeight.bold),
                  ),
                  trailing: Text(
                    'INR ${_money(s['netPayable'])}',
                    style: const TextStyle(
                      fontWeight: FontWeight.bold,
                      fontSize: 16,
                    ),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          if (_error != null)
            Text(_error!, style: const TextStyle(color: Colors.red)),
          FilledButton.icon(
            onPressed: _isOpening ? null : _openPdf,
            icon: const Icon(Icons.picture_as_pdf),
            label: Text(_isOpening ? 'Opening PDF...' : 'View Payslip PDF'),
          ),
        ],
      ),
    );
  }
}
