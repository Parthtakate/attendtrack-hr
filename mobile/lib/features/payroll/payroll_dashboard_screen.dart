import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import '../leaves/leave_labels.dart';
import 'payroll_labels.dart';
import 'payroll_repository.dart';

class PayrollDashboardScreen extends ConsumerStatefulWidget {
  const PayrollDashboardScreen({super.key});

  @override
  ConsumerState<PayrollDashboardScreen> createState() =>
      _PayrollDashboardScreenState();
}

class _PayrollDashboardScreenState extends ConsumerState<PayrollDashboardScreen> {
  // Payroll is made for the month that has just ended.
  final _lastMonth = DateTime(DateTime.now().year, DateTime.now().month - 1);
  late int _month = _lastMonth.month;
  late int _year = _lastMonth.year;
  int? _computedWorkingDays;
  bool _isLoading = true;
  bool _isGenerating = false;
  bool _isFinalizing = false;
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

  Widget _breakdownRow(String label, String value, {bool bold = false}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Expanded(
            child: Text(
              label,
              style: TextStyle(fontWeight: bold ? FontWeight.bold : FontWeight.normal),
            ),
          ),
          const SizedBox(width: 8),
          Flexible(
            child: Text(
              value,
              textAlign: TextAlign.end,
              style: TextStyle(fontWeight: bold ? FontWeight.bold : FontWeight.normal),
            ),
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
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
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
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _isGenerating = false);
    }
  }

  Future<Map<String, dynamic>?> _openBatch(String batchId) async {
    try {
      final batch = await ref.read(payrollRepositoryProvider).getBatch(batchId);
      if (!mounted) return null;
      setState(() => _selectedBatch = batch);
      return batch;
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
      return null;
    }
  }

  /// Loads the draft again first, so that the confirmation shows the current state.
  Future<void> _finalize(String batchId) async {
    if (_isFinalizing) return;
    setState(() => _isFinalizing = true);
    try {
      final batch = await _openBatch(batchId);
      if (batch == null || !mounted) return;
      if (!await _confirmFinalize(batch) || !mounted) return;
      await ref.read(payrollRepositoryProvider).finalizeBatch(batchId);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Payroll finalized.')),
      );
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _isFinalizing = false);
    }
    if (!mounted) return;
    await _loadBatches();
    if (mounted) await _openBatch(batchId);
  }

  Future<bool> _confirmFinalize(Map<String, dynamic> batch) async {
    final period = '${batch['month']}/${batch['year']} (v${batch['version']})';
    final problems = _maps(batch['problems']);
    final snapshots = _maps(batch['snapshots']);
    final total = snapshots.fold<double>(
      0,
      (sum, s) => sum + (double.tryParse('${s['netPayable']}') ?? 0),
    );
    final excluded = _maps(batch['excludedEmployees']).length;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => problems.isNotEmpty
          ? AlertDialog(
              title: const Text('Cannot Finalize'),
              content: SingleChildScrollView(
                child: Text(problems.map((p) => '${p['message']}.').join('\n\n')),
              ),
              actions: [
                FilledButton(
                  onPressed: () => Navigator.pop(ctx, false),
                  child: const Text('OK'),
                ),
              ],
            )
          : AlertDialog(
              title: Text('Finalize Payroll $period?'),
              content: SingleChildScrollView(
                child: Text(
                  '${batch['correctsBatchId'] != null ? 'This correction replaces the payroll that is already finalized.\n\n' : ''}'
                  'Employees: ${snapshots.length}\n'
                  'Not in this payroll: $excluded\n'
                  'Total net payable: INR ${money(total)}\n\n'
                  'A finalized payroll cannot be changed, and employees can see their payslips.',
                ),
              ),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(ctx, false),
                  child: const Text('Cancel'),
                ),
                FilledButton(
                  onPressed: () => Navigator.pop(ctx, true),
                  child: const Text('Finalize'),
                ),
              ],
            ),
    );
    return confirmed == true;
  }

  static List<Map<String, dynamic>> _maps(dynamic list) =>
      (list as List<dynamic>? ?? []).cast<Map<String, dynamic>>();

  Widget _notice(IconData icon, String title, Iterable<String> lines) {
    return Card(
      child: ListTile(
        leading: Icon(icon, color: Colors.orange),
        title: Text(title),
        subtitle: lines.isEmpty ? null : Text(lines.join('\n')),
      ),
    );
  }

  /// What HR has to know before finalizing, or after a later change.
  List<Widget> _notices(Map<String, dynamic> batch) {
    final isDraft = batch['status'] == 'DRAFT';
    final problems = _maps(batch['problems']);
    final changed = _maps(batch['changedEmployees']);
    final excluded = _maps(batch['excludedEmployees']);
    return [
      if (problems.isNotEmpty)
        _notice(
          Icons.warning_amber,
          'Cannot be finalized',
          problems.map((p) => '${p['message']}.'),
        ),
      if (changed.isNotEmpty)
        _notice(
          Icons.sync_problem,
          isDraft ? 'Changed since this draft' : 'Changed since this payroll was finalized',
          [
            for (final p in changed)
              '${personName(p)}: now INR ${money(p['netPayable'])}',
            if (!isDraft)
              'The finalized payroll stays as it is. An admin can generate a correction draft.',
          ],
        ),
      if (excluded.isNotEmpty)
        _notice(
          Icons.person_off,
          'Not in this payroll',
          excluded.map((p) => '${personName(p)}: ${p['reason']}'),
        ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final selected = _selectedBatch;
    final snapshots = _maps(selected?['snapshots']);

    return Scaffold(
      appBar: AppBar(title: const Text('Payroll Management')),
      body: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          children: [
            // A second line on small phones.
            SizedBox(
              width: double.infinity,
              child: Wrap(
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: 12,
                children: [
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      DropdownButton<int>(
                        value: _month,
                        items: List.generate(
                          12,
                          (i) => DropdownMenuItem(value: i + 1, child: Text('Month ${i + 1}')),
                        ),
                        onChanged: (v) {
                          setState(() {
                            _month = v ?? _month;
                            _computedWorkingDays = null;
                          });
                          _loadWorkingDays();
                        },
                      ),
                      const SizedBox(width: 12),
                      DropdownButton<int>(
                        value: _year,
                        items: [
                          for (var y = 2025; y <= DateTime.now().year; y++)
                            DropdownMenuItem(value: y, child: Text('$y')),
                        ],
                        onChanged: (v) {
                          setState(() {
                            _year = v ?? _year;
                            _computedWorkingDays = null;
                          });
                          _loadWorkingDays();
                        },
                      ),
                    ],
                  ),
                  FilledButton.icon(
                    onPressed: _isGenerating ? null : _generateDraft,
                    icon: const Icon(Icons.calculate),
                    label: Text(_isGenerating ? 'Generating...' : 'Generate Draft'),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                const Icon(Icons.event_available, size: 18),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    _computedWorkingDays == null
                        ? 'Working days: loading...'
                        : 'Working days in $_month/$_year (after holidays & weekly offs): '
                            '$_computedWorkingDays',
                  ),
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
                          // An older draft cannot be finalized; the server refuses it.
                          final isNewest = _batches.every((o) =>
                              identical(o, b) ||
                              o['month'] != b['month'] ||
                              o['year'] != b['year'] ||
                              (o['version'] as num? ?? 0) <=
                                  (b['version'] as num? ?? 0));
                          return Card(
                            child: ListTile(
                              title: Text('${b['month']}/${b['year']} (v${b['version']})'),
                              subtitle: Text(
                                'Status: $status'
                                '${b['correctsBatchId'] != null ? ' • Correction' : ''}',
                              ),
                              trailing: status != 'DRAFT'
                                  ? const Icon(Icons.lock, color: Colors.green)
                                  : isNewest
                                      ? TextButton(
                                          onPressed: _isFinalizing
                                              ? null
                                              : () => _finalize(b['id'] as String),
                                          child: const Text('Finalize'),
                                        )
                                      : const Text(
                                          'Outdated',
                                          style: TextStyle(color: Colors.grey),
                                        ),
                              onTap: () => _openBatch(b['id'] as String),
                            ),
                          );
                        }),
                        if (selected != null) ...[
                          const SizedBox(height: 16),
                          Text(
                            'Employee Salary Breakdown '
                            '${selected['month']}/${selected['year']} (v${selected['version']})',
                            style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 16),
                          ),
                          ..._notices(selected),
                          ...snapshots.map((s) => Card(
                                child: Padding(
                                  padding: const EdgeInsets.all(12),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        personName(s['employee'] as Map<String, dynamic>?),
                                        style: const TextStyle(fontWeight: FontWeight.bold),
                                      ),
                                      const Divider(),
                                      for (final (label, value) in salaryLines(s))
                                        _breakdownRow(label, value),
                                      _breakdownRow(
                                        'Net Payable',
                                        'INR ${money(s['netPayable'])}',
                                        bold: true,
                                      ),
                                      for (final note in s['notes'] as List<dynamic>? ?? [])
                                        Padding(
                                          padding: const EdgeInsets.only(top: 4),
                                          child: Text(
                                            '$note.',
                                            style: const TextStyle(color: Colors.deepOrange),
                                          ),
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
