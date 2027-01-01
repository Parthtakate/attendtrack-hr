import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../core/network/api_error_mapper.dart';
import 'payroll_labels.dart';
import 'payroll_repository.dart';
import 'payslip_details_screen.dart';

class EmployeePayslipsScreen extends ConsumerStatefulWidget {
  const EmployeePayslipsScreen({super.key, required this.employeeId});

  final String employeeId;

  @override
  ConsumerState<EmployeePayslipsScreen> createState() =>
      _EmployeePayslipsScreenState();
}

class _EmployeePayslipsScreenState
    extends ConsumerState<EmployeePayslipsScreen> {
  bool _isLoading = true;
  List<Map<String, dynamic>> _payslips = [];
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _isLoading = true;
      _error = null;
    });
    try {
      final list = await ref
          .read(payrollRepositoryProvider)
          .getEmployeePayslips(widget.employeeId);
      if (mounted) setState(() => _payslips = list);
    } catch (e) {
      if (mounted) setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> _openPdf(String batchId) async {
    try {
      final url = await ref
          .read(payrollRepositoryProvider)
          .getPayslipSignedUrl(batchId, widget.employeeId);
      final uri = Uri.parse(url);
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('My Payslips')),
      body: _isLoading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(_error!, style: const TextStyle(color: Colors.red)),
                      const SizedBox(height: 8),
                      FilledButton(onPressed: _load, child: const Text('Retry')),
                    ],
                  ),
                )
              : _payslips.isEmpty
                  ? const Center(child: Text('No finalized payslips available.'))
                  : ListView.builder(
                  padding: const EdgeInsets.all(16),
                  itemCount: _payslips.length,
                  itemBuilder: (ctx, i) {
                    final item = _payslips[i];
                    final batch = item['batch'] as Map<String, dynamic>;
                    return Card(
                      child: ListTile(
                        title: Text(
                          'Payslip ${batch['month']}/${batch['year']} (v${batch['version']})',
                        ),
                        subtitle: Text(
                          '${item['isReplaced'] == true ? 'Replaced by a later correction\n' : ''}'
                          'Working days: ${item['workingDays']} | '
                          'Deduction: INR ${money(item['deductionAmount'])} | '
                          'Net Payable: INR ${money(item['netPayable'])}',
                        ),
                        onTap: () => Navigator.push(
                          context,
                          MaterialPageRoute(
                            builder: (_) => PayslipDetailsScreen(
                              employeeId: widget.employeeId,
                              snapshot: item,
                            ),
                          ),
                        ),
                        trailing: IconButton(
                          icon: const Icon(Icons.picture_as_pdf),
                          onPressed: () => _openPdf(batch['id'] as String),
                        ),
                      ),
                    );
                  },
                ),
    );
  }
}
