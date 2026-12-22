import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../shared/widgets/status_badge.dart';
import '../leaves/leaves_repository.dart';

class HrLeaveRequestDetailsScreen extends ConsumerStatefulWidget {
  const HrLeaveRequestDetailsScreen({
    super.key,
    required this.leave,
    required this.onReviewed,
  });

  final Map<String, dynamic> leave;
  final VoidCallback onReviewed;

  @override
  ConsumerState<HrLeaveRequestDetailsScreen> createState() =>
      _HrLeaveRequestDetailsScreenState();
}

class _HrLeaveRequestDetailsScreenState
    extends ConsumerState<HrLeaveRequestDetailsScreen> {
  final _noteCtrl = TextEditingController();
  bool _isSubmitting = false;

  @override
  void dispose() {
    _noteCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit(bool approve) async {
    if (_isSubmitting) return;
    setState(() => _isSubmitting = true);
    try {
      final repo = ref.read(leavesRepositoryProvider);
      final id = widget.leave['id'] as String;
      if (approve) {
        await repo.approveLeave(id, reviewNote: _noteCtrl.text.trim());
      } else {
        await repo.rejectLeave(id, reviewNote: _noteCtrl.text.trim());
      }
      widget.onReviewed();
      if (mounted) Navigator.pop(context);
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final lv = widget.leave;
    final status = lv['status'] as String;
    final isPending = status == 'PENDING';

    return Scaffold(
      appBar: AppBar(title: const Text('Leave Request Details')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: Column(
              children: [
                ListTile(
                  title: const Text('Employee ID'),
                  subtitle: Text('${lv['employeeId']}'),
                  trailing: StatusBadge(status: status),
                ),
                ListTile(
                  title: const Text('Leave Type'),
                  subtitle: Text('${lv['type']} (${lv['isHalfDay'] == true ? 'Half Day' : 'Full Day'})'),
                ),
                ListTile(
                  title: const Text('Dates'),
                  subtitle: Text(
                    '${(lv['startDate'] as String).substring(0, 10)} → '
                    '${(lv['endDate'] as String).substring(0, 10)}',
                  ),
                ),
                if (lv['reason'] != null)
                  ListTile(
                    title: const Text('Reason'),
                    subtitle: Text('${lv['reason']}'),
                  ),
              ],
            ),
          ),
          if (isPending) ...[
            const SizedBox(height: 16),
            TextField(
              controller: _noteCtrl,
              decoration: const InputDecoration(
                labelText: 'Reviewer Note (optional)',
                border: OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 16),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: _isSubmitting ? null : () => _submit(false),
                    child: const Text('Reject'),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: FilledButton(
                    onPressed: _isSubmitting ? null : () => _submit(true),
                    child: const Text('Approve'),
                  ),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}
