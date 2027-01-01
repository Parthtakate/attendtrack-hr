import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../core/network/api_error_mapper.dart';
import '../leaves/leave_labels.dart';
import 'payroll_labels.dart';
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

  String _workingDayNote(Map<String, dynamic> s) {
    final b = s['workingDayBreakdown'];
    if (b is! Map) return 'Calculated from holiday calendar';
    return 'Calendar ${b['calendarDays'] ?? 0} - weekly offs '
        '${b['weeklyOffCount'] ?? 0} - holidays '
        '${(b['indiaHolidayCount'] ?? 0) + (b['companyHolidayCount'] ?? 0)}';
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
        setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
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
                if (s['isReplaced'] == true)
                  const ListTile(
                    leading: Icon(Icons.info_outline, color: Colors.orange),
                    title: Text('Replaced by a later correction'),
                  ),
                for (final (label, value) in salaryLines(s))
                  ListTile(title: Text(label), trailing: Text(value)),
                const Divider(),
                ListTile(
                  title: const Text(
                    'Net Payable',
                    style: TextStyle(fontWeight: FontWeight.bold),
                  ),
                  trailing: Text(
                    'INR ${money(s['netPayable'])}',
                    style: const TextStyle(
                      fontWeight: FontWeight.bold,
                      fontSize: 16,
                    ),
                  ),
                ),
                const Divider(),
                ListTile(
                  title: const Text('Working-day breakdown'),
                  subtitle: Text(_workingDayNote(s)),
                  trailing: Text(dayCount(s['workingDays'])),
                ),
                if (s['holidayCalendarVersion'] != null)
                  ListTile(
                    title: const Text('Holiday calendar version'),
                    trailing: Text('${s['holidayCalendarVersion']}'),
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
