import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'leaves_repository.dart';

class LeavesDashboardScreen extends ConsumerStatefulWidget {
  const LeavesDashboardScreen({
    super.key,
    required this.currentUserId,
    required this.currentUserRole,
  });

  final String currentUserId;
  final String currentUserRole;

  @override
  ConsumerState<LeavesDashboardScreen> createState() =>
      _LeavesDashboardScreenState();
}

class _LeavesDashboardScreenState extends ConsumerState<LeavesDashboardScreen> {
  bool _isLoading = true;
  String? _error;
  List<Map<String, dynamic>> _balances = [];
  List<Map<String, dynamic>> _leaves = [];
  String? _selectedStatus;

  bool get _isHrOrAdmin =>
      widget.currentUserRole == 'HR' || widget.currentUserRole == 'ADMIN';

  bool get _isSupervisor => widget.currentUserRole == 'SUPERVISOR';

  @override
  void initState() {
    super.initState();
    _loadData();
  }

  Future<void> _loadData() async {
    setState(() {
      _isLoading = true;
      _error = null;
    });
    try {
      final repo = ref.read(leavesRepositoryProvider);
      final year = DateTime.now().year;
      final balancesFuture = _isHrOrAdmin || _isSupervisor
          ? Future.value(<Map<String, dynamic>>[])
          : repo.getBalances(widget.currentUserId, year);
      final leavesFuture = repo.getLeaves(
        status: _isHrOrAdmin ? _selectedStatus : null,
      );

      final results = await Future.wait([balancesFuture, leavesFuture]);
      if (!mounted) return;
      setState(() {
        _balances = results[0];
        _leaves = results[1];
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = 'Failed to load leaves: $e');
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> _reviewLeave(String leaveId, bool approve) async {
    final noteController = TextEditingController();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(approve ? 'Approve Leave' : 'Reject Leave'),
        content: TextField(
          controller: noteController,
          decoration: const InputDecoration(
            labelText: 'Review Note (optional)',
            border: OutlineInputBorder(),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(approve ? 'Approve' : 'Reject'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;

    final repo = ref.read(leavesRepositoryProvider);
    if (approve) {
      await repo.approveLeave(leaveId, reviewNote: noteController.text.trim());
    } else {
      await repo.rejectLeave(leaveId, reviewNote: noteController.text.trim());
    }
    await _loadData();
  }

  Future<void> _openApplyDialog() async {
    String type = 'CASUAL';
    bool isHalfDay = false;
    final startCtrl = TextEditingController(
      text: DateTime.now().toIso8601String().substring(0, 10),
    );
    final endCtrl = TextEditingController(
      text: DateTime.now().toIso8601String().substring(0, 10),
    );
    final reasonCtrl = TextEditingController();

    final submitted = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          title: const Text('Apply Leave'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: type,
                  items: const [
                    DropdownMenuItem(value: 'CASUAL', child: Text('Casual')),
                    DropdownMenuItem(value: 'SICK', child: Text('Sick')),
                    DropdownMenuItem(value: 'EARNED', child: Text('Earned')),
                    DropdownMenuItem(value: 'UNPAID', child: Text('Unpaid')),
                  ],
                  onChanged: (v) => setDialogState(() => type = v ?? 'CASUAL'),
                  decoration: const InputDecoration(labelText: 'Leave Type'),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: startCtrl,
                  decoration: const InputDecoration(labelText: 'Start (YYYY-MM-DD)'),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: endCtrl,
                  decoration: const InputDecoration(labelText: 'End (YYYY-MM-DD)'),
                ),
                CheckboxListTile(
                  value: isHalfDay,
                  onChanged: (v) => setDialogState(() => isHalfDay = v ?? false),
                  title: const Text('Half Day'),
                  contentPadding: EdgeInsets.zero,
                ),
                TextField(
                  controller: reasonCtrl,
                  decoration: const InputDecoration(labelText: 'Reason'),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Submit'),
            ),
          ],
        ),
      ),
    );

    if (submitted != true) return;

    await ref.read(leavesRepositoryProvider).applyLeave(
          type: type,
          startDate: startCtrl.text.trim(),
          endDate: endCtrl.text.trim(),
          isHalfDay: isHalfDay,
          reason: reasonCtrl.text.trim(),
        );
    await _loadData();
  }

  @override
  Widget build(BuildContext context) {
    final title = _isHrOrAdmin
        ? 'HR Pending Leaves'
        : _isSupervisor
            ? 'Team Leaves (Read-Only)'
            : 'My Leaves';

    return Scaffold(
      appBar: AppBar(title: Text(title)),
      floatingActionButton: (!_isHrOrAdmin && !_isSupervisor)
          ? FloatingActionButton.extended(
              onPressed: _openApplyDialog,
              icon: const Icon(Icons.add),
              label: const Text('Apply Leave'),
            )
          : null,
      body: _isLoading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(child: Text(_error!, style: const TextStyle(color: Colors.red)))
              : RefreshIndicator(
                  onRefresh: _loadData,
                  child: ListView(
                    padding: const EdgeInsets.all(16),
                    children: [
                      if (_isHrOrAdmin) ...[
                        Wrap(
                          spacing: 8,
                          children: [
                            for (final entry in const <String?, String>{
                              null: 'All',
                              'PENDING': 'Pending',
                              'APPROVED': 'Approved',
                              'REJECTED': 'Rejected',
                            }.entries)
                              ChoiceChip(
                                label: Text(entry.value),
                                selected: _selectedStatus == entry.key,
                                onSelected: (_) {
                                  setState(() => _selectedStatus = entry.key);
                                  _loadData();
                                },
                              ),
                          ],
                        ),
                        const SizedBox(height: 12),
                      ],
                      if (_balances.isNotEmpty) ...[
                        const Text(
                          'Leave Balances',
                          style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
                        ),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: _balances.map((b) {
                            final allowed = b['totalAllowed'] ?? 0;
                            final used = b['used'] ?? 0;
                            return Card(
                              child: Padding(
                                padding: const EdgeInsets.all(12),
                                child: Column(
                                  children: [
                                    Text(
                                      '${b['leaveType']}',
                                      style: const TextStyle(fontWeight: FontWeight.bold),
                                    ),
                                    Text('Used: $used / $allowed'),
                                  ],
                                ),
                              ),
                            );
                          }).toList(),
                        ),
                        const SizedBox(height: 16),
                      ],
                      const Text(
                        'Leave Requests',
                        style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
                      ),
                      const SizedBox(height: 8),
                      if (_leaves.isEmpty)
                        const Padding(
                          padding: EdgeInsets.symmetric(vertical: 24),
                          child: Center(child: Text('No leave requests found.')),
                        )
                      else
                        ..._leaves.map((lv) {
                          final id = lv['id'] as String;
                          final status = lv['status'] as String;
                          return Card(
                            child: ListTile(
                              title: Text('${lv['type']} • $status'),
                              subtitle: Text(
                                '${(lv['startDate'] as String).substring(0, 10)} → '
                                '${(lv['endDate'] as String).substring(0, 10)}'
                                '${lv['reason'] != null ? '\n${lv['reason']}' : ''}',
                              ),
                              trailing: _isHrOrAdmin && status == 'PENDING'
                                  ? Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        IconButton(
                                          tooltip: 'Approve Leave',
                                          icon: const Icon(Icons.check, color: Colors.green),
                                          onPressed: () => _reviewLeave(id, true),
                                        ),
                                        IconButton(
                                          tooltip: 'Reject Leave',
                                          icon: const Icon(Icons.close, color: Colors.red),
                                          onPressed: () => _reviewLeave(id, false),
                                        ),
                                      ],
                                    )
                                  : null,
                            ),
                          );
                        }),
                    ],
                  ),
                ),
    );
  }
}
