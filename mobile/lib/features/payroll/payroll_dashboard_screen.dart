import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'payroll_repository.dart';

class PayrollDashboardScreen extends ConsumerStatefulWidget {
  const PayrollDashboardScreen({super.key});

  @override
  ConsumerState<PayrollDashboardScreen> createState() =>
      _PayrollDashboardScreenState();
}

class _PayrollDashboardScreenState extends ConsumerState<PayrollDashboardScreen> {
  int _month = DateTime.now().month;
  int _year = DateTime.now().year;
  int? _computedWorkingDays;
  bool _isLoading = true;
  bool _isGenerating = false;
  List<Map<String, dynamic>> _batches = [];
  Map<String, dynamic>? _selectedBatch;

  @override
  void initState() {
    super.initState();
    _loadBatches();
    _loadWorkingDays();
  }

  Future<void> _loadWorkingDays() async {
    try {
      final info = await ref
          .read(payrollRepositoryProvider)
          .getMonthWorkingDays(month: _month, year: _year);
      if (!mounted) return;
      setState(() => _computedWorkingDays = info['workingDays'] as int?);
    } catch (_) {
      if (mounted) setState(() => _computedWorkingDays = null);
    }
  }

  String _money(dynamic value) {
    final n = double.tryParse(value.toString());
    return n == null ? '${value ?? 0}' : n.toStringAsFixed(2);
  }

  String _count(dynamic value) => '${value ?? 0}';

  String _perDaySalary(Map<String, dynamic> s) {
    final stored = double.tryParse((s['perDaySalary'] ?? '').toString());
    if (stored != null && stored > 0) return stored.toStringAsFixed(2);
    final monthly = double.tryParse(s['monthlySalary'].toString()) ?? 0;
    final days = double.tryParse(s['workingDays'].toString()) ?? 0;
    return days > 0 ? (monthly / days).toStringAsFixed(2) : '0.00';
  }

  Widget _breakdownRow(String label, String value, {bool bold = false}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(
            label,
            style: TextStyle(fontWeight: bold ? FontWeight.bold : FontWeight.normal),
          ),
          Text(
            value,
            style: TextStyle(fontWeight: bold ? FontWeight.bold : FontWeight.normal),
          ),
        ],
      ),
    );
  }

  Future<void> _loadBatches() async {
    setState(() => _isLoading = true);
    try {
      final batches = await ref.read(payrollRepositoryProvider).listBatches();
      if (!mounted) return;
      setState(() => _batches = batches);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to load payroll batches: $e')),
        );
      }
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> _generateDraft() async {
    setState(() => _isGenerating = true);
    try {
      final batch = await ref.read(payrollRepositoryProvider).generateDraft(
            month: _month,
            year: _year,
          );
      await _loadBatches();
      await _loadWorkingDays();
      if (!mounted) return;
      setState(() => _selectedBatch = batch);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to generate draft: $e')),
        );
      }
    } finally {
      if (mounted) setState(() => _isGenerating = false);
    }
  }

  Future<void> _finalize(String batchId) async {
    try {
      await ref.read(payrollRepositoryProvider).finalizeBatch(batchId);
      await _loadBatches();
      final updated = await ref.read(payrollRepositoryProvider).getBatch(batchId);
      if (!mounted) return;
      setState(() => _selectedBatch = updated);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to finalize batch: $e')),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final snapshots =
        (_selectedBatch?['snapshots'] as List<dynamic>? ?? []).cast<Map<String, dynamic>>();

    return Scaffold(
      appBar: AppBar(title: const Text('Payroll Management')),
      body: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          children: [
            Row(
              children: [
                DropdownButton<int>(
                  value: _month,
                  items: List.generate(
                    12,
                    (i) => DropdownMenuItem(value: i + 1, child: Text('Month ${i + 1}')),
                  ),
                  onChanged: (v) {
                    setState(() => _month = v ?? _month);
                    _loadWorkingDays();
                  },
                ),
                const SizedBox(width: 12),
                DropdownButton<int>(
                  value: _year,
                  items: [2025, 2026, 2027]
                      .map((y) => DropdownMenuItem(value: y, child: Text('$y')))
                      .toList(),
                  onChanged: (v) {
                    setState(() => _year = v ?? _year);
                    _loadWorkingDays();
                  },
                ),
                const Spacer(),
                FilledButton.icon(
                  onPressed: _isGenerating ? null : _generateDraft,
                  icon: const Icon(Icons.calculate),
                  label: Text(_isGenerating ? 'Generating...' : 'Generate Draft'),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                const Icon(Icons.event_available, size: 18),
                const SizedBox(width: 6),
                Text(
                  _computedWorkingDays == null
                      ? 'Working days: loading...'
                      : 'Working days this month (after holidays & weekly offs): '
                          '$_computedWorkingDays',
                ),
              ],
            ),
            const SizedBox(height: 12),
            Expanded(
              child: _isLoading
                  ? const Center(child: CircularProgressIndicator())
                  : ListView(
                      children: [
                        const Text(
                          'Payroll History',
                          style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16),
                        ),
                        if (_batches.isEmpty)
                          const Padding(
                            padding: EdgeInsets.symmetric(vertical: 16),
                            child: Text('No payroll batches generated yet.'),
                          )
                        else
                          ..._batches.map((b) {
                          final status = b['status'] as String;
                          return Card(
                            child: ListTile(
                              title: Text('${b['month']}/${b['year']} (v${b['version']})'),
                              subtitle: Text('Status: $status'),
                              trailing: status == 'DRAFT'
                                  ? TextButton(
                                      onPressed: () => _finalize(b['id'] as String),
                                      child: const Text('Finalize'),
                                    )
                                  : const Icon(Icons.lock, color: Colors.green),
                              onTap: () async {
                                final full = await ref
                                    .read(payrollRepositoryProvider)
                                    .getBatch(b['id'] as String);
                                if (mounted) setState(() => _selectedBatch = full);
                              },
                            ),
                          );
                        }),
                        if (snapshots.isNotEmpty) ...[
                          const SizedBox(height: 16),
                          const Text(
                            'Employee Salary Breakdown',
                            style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16),
                          ),
                          ...snapshots.map((s) => Card(
                                child: Padding(
                                  padding: const EdgeInsets.all(12),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        'Employee: ${s['employeeId']}',
                                        style: const TextStyle(fontWeight: FontWeight.bold),
                                      ),
                                      const Divider(),
                                      _breakdownRow(
                                        'Monthly salary',
                                        'INR ${_money(s['monthlySalary'])}',
                                      ),
                                      _breakdownRow(
                                        'Total working days',
                                        _count(s['workingDays']),
                                      ),
                                      _breakdownRow(
                                        'Per-day salary',
                                        'INR ${_perDaySalary(s)}',
                                      ),
                                      _breakdownRow(
                                        'Full-day absences',
                                        _count(s['absentDays']),
                                      ),
                                      _breakdownRow(
                                        'Half-day absences',
                                        _count(s['halfAbsentDays']),
                                      ),
                                      _breakdownRow(
                                        'Unpaid leave days',
                                        _money(s['unpaidLeaveDays']),
                                      ),
                                      _breakdownRow(
                                        'Total deduction',
                                        'INR ${_money(s['deductionAmount'])}',
                                      ),
                                      _breakdownRow(
                                        'Net payable',
                                        'INR ${_money(s['netPayable'])}',
                                        bold: true,
                                      ),
                                    ],
                                  ),
                                ),
                              )),
                        ],
                      ],
                    ),
            ),
          ],
        ),
      ),
    );
  }
}
