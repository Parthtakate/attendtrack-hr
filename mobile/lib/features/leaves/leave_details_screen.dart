import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import '../../shared/ist_time.dart';
import '../../shared/widgets/status_badge.dart';
import '../payroll/payroll_labels.dart';
import 'leave_labels.dart';
import 'leaves_repository.dart';

const _eventNames = {
  'LEAVE_SUBMITTED': 'Requested',
  'LEAVE_APPROVED': 'Approved',
  'LEAVE_REJECTED': 'Rejected',
  'LEAVE_SHORTENED': 'Shortened',
  'LEAVE_CANCEL_REQUESTED': 'Asked to Cancel',
  'LEAVE_CANCEL_DECLINED': 'Cancellation Declined',
  'LEAVE_CANCELLED': 'Cancelled',
};

/// One leave with its history, and what the current user may do with it.
class LeaveDetailsScreen extends ConsumerStatefulWidget {
  const LeaveDetailsScreen({
    super.key,
    required this.leaveId,
    required this.currentUserId,
    required this.currentUserRole,
    required this.onUpdated,
  });

  final String leaveId;
  final String currentUserId;
  final String currentUserRole;
  final VoidCallback onUpdated;

  @override
  ConsumerState<LeaveDetailsScreen> createState() => _LeaveDetailsScreenState();
}

class _LeaveDetailsScreenState extends ConsumerState<LeaveDetailsScreen> {
  bool _isLoading = true;
  bool _isSubmitting = false;
  String? _error;
  Map<String, dynamic> _leave = {};

  bool get _isOwn => _leave['employeeId'] == widget.currentUserId;

  bool get _isHrOrAdmin =>
      widget.currentUserRole == 'HR' || widget.currentUserRole == 'ADMIN';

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
      final leave =
          await ref.read(leavesRepositoryProvider).getLeave(widget.leaveId);
      if (mounted) setState(() => _leave = leave);
    } catch (e) {
      if (mounted) setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> _change(
    String done,
    Future<Map<String, dynamic>> Function(LeavesRepository repo) change,
  ) async {
    if (_isSubmitting) return;
    setState(() => _isSubmitting = true);
    try {
      final result = await change(ref.read(leavesRepositoryProvider));
      // First, because the list must also change if this page was closed already.
      widget.onUpdated();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(done)));
      await showPayrollFinalizedNotice(context, result);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
    // Also after a refusal: someone else may have decided in the meantime.
    if (mounted) await _load();
  }

  /// Asks for a confirmation with a text. Returns null if the user goes back.
  Future<String?> _confirm({
    required String title,
    required String action,
    String label = 'Reason',
    bool isRequired = true,
    String? message,
  }) {
    final controller = TextEditingController();
    String? inputError;
    return showDialog<String>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          title: Text(title),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (message != null) ...[
                  Text(message),
                  const SizedBox(height: 12),
                ],
                TextField(
                  controller: controller,
                  maxLength: 500,
                  decoration: InputDecoration(
                    labelText: isRequired ? label : '$label (Optional)',
                    counterText: '',
                  ),
                ),
                if (inputError != null) ...[
                  const SizedBox(height: 8),
                  Text(inputError!, style: const TextStyle(color: Colors.red)),
                ],
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: Text(action == 'Cancel Leave' ? 'Back' : 'Cancel'),
            ),
            FilledButton(
              onPressed: () {
                final text = controller.text.trim();
                if (isRequired && text.isEmpty) {
                  setDialogState(() => inputError = 'Enter a reason.');
                  return;
                }
                Navigator.pop(ctx, text);
              },
              child: Text(action),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _approve() async {
    final note = await _confirm(
      title: 'Approve Leave',
      action: 'Approve',
      label: 'Note',
      isRequired: false,
    );
    if (note == null) return;
    await _change(
        'Leave approved.', (r) => r.approveLeave(widget.leaveId, note: note));
  }

  Future<void> _reject() async {
    final note = await _confirm(title: 'Reject Leave', action: 'Reject');
    if (note == null) return;
    await _change(
        'Leave rejected.', (r) => r.rejectLeave(widget.leaveId, note: note));
  }

  Future<void> _withdraw() async {
    final reason = await _confirm(
      title: 'Withdraw Request',
      action: 'Withdraw',
      isRequired: false,
    );
    if (reason == null) return;
    await _change(
      'Leave request withdrawn.',
      (r) => r.cancelLeave(widget.leaveId, reason: reason),
    );
  }

  Future<void> _askToCancel() async {
    final reason = await _confirm(
      title: 'Ask to Cancel',
      action: 'Send',
      message: 'Your leave stays approved until HR cancels it.',
    );
    if (reason == null) return;
    await _change(
      'HR has been asked to cancel this leave.',
      (r) => r.cancelLeave(widget.leaveId, reason: reason),
    );
  }

  Future<void> _cancel() async {
    final reason = await _confirm(
      title: 'Cancel Leave',
      action: 'Cancel Leave',
      message: _leave['type'] == 'UNPAID'
          ? 'These days are no longer unpaid leave.'
          : '${daysText(_leave['days'])} will be given back.',
    );
    if (reason == null) return;
    await _change(
      'Leave cancelled.',
      (r) => r.cancelLeave(widget.leaveId, reason: reason),
    );
  }

  Future<void> _keep() async {
    final note = await _confirm(
      title: 'Keep Leave',
      action: 'Keep Leave',
      message: 'The leave stays approved.',
    );
    if (note == null) return;
    await _change(
        'Leave kept.', (r) => r.keepLeave(widget.leaveId, note: note));
  }

  Future<void> _shorten() async {
    final first = DateTime.parse(isoDate(_leave['startDate']));
    final last = DateTime.parse(isoDate(_leave['endDate']));
    final reasonController = TextEditingController();
    var start = first;
    var end = last;
    String? inputError;

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) {
          Widget dateTile(String label, {required bool isStart}) => ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text('$label: ${isoDate(isStart ? start : end)}'),
                trailing: const Icon(Icons.calendar_today),
                onTap: () async {
                  final picked = await showDatePicker(
                    context: ctx,
                    initialDate: isStart ? start : end,
                    firstDate: isStart ? first : start,
                    lastDate: isStart ? end : last,
                  );
                  if (picked != null) {
                    setDialogState(() {
                      isStart ? start = picked : end = picked;
                      inputError = null;
                    });
                  }
                },
              );
          return AlertDialog(
            title: const Text('Shorten Leave'),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  dateTile('Start Date', isStart: true),
                  dateTile('End Date', isStart: false),
                  TextField(
                    controller: reasonController,
                    maxLength: 500,
                    decoration: const InputDecoration(
                      labelText: 'Reason',
                      counterText: '',
                    ),
                  ),
                  if (inputError != null) ...[
                    const SizedBox(height: 8),
                    Text(inputError!,
                        style: const TextStyle(color: Colors.red)),
                  ],
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: const Text('Cancel'),
              ),
              FilledButton(
                onPressed: () {
                  if (start == first && end == last) {
                    setDialogState(() =>
                        inputError = 'Choose a later start or an earlier end.');
                  } else if (reasonController.text.trim().isEmpty) {
                    setDialogState(() => inputError = 'Enter a reason.');
                  } else {
                    Navigator.pop(ctx, true);
                  }
                },
                child: const Text('Shorten'),
              ),
            ],
          );
        },
      ),
    );
    if (confirmed != true) return;
    await _change(
      'Leave shortened.',
      (r) => r.shortenLeave(
        widget.leaveId,
        startDate: isoDate(start),
        endDate: isoDate(end),
        reason: reasonController.text.trim(),
      ),
    );
  }

  /// The buttons for this user and this status; the server checks the same rules.
  List<Widget> _actions() {
    final isPending = _leave['status'] == 'PENDING';
    final isApproved = _leave['status'] == 'APPROVED';
    final asksToCancel = _leave['cancelRequestedAt'] != null;
    final isOneDay = isoDate(_leave['startDate']) == isoDate(_leave['endDate']);

    Widget main(String label, VoidCallback action) => FilledButton(
          onPressed: _isSubmitting ? null : action,
          child: Text(label),
        );
    Widget second(String label, VoidCallback action) => OutlinedButton(
          onPressed: _isSubmitting ? null : action,
          child: Text(label),
        );

    if (_isOwn) {
      return [
        if (isPending) second('Withdraw Request', _withdraw),
        if (isApproved && !asksToCancel) second('Ask to Cancel', _askToCancel),
      ];
    }
    if (!_isHrOrAdmin) return [];
    return [
      if (isPending) ...[main('Approve', _approve), second('Reject', _reject)],
      if (isApproved) ...[
        if (asksToCancel) ...[
          main('Cancel Leave', _cancel),
          second('Keep Leave', _keep),
        ] else
          second('Cancel Leave', _cancel),
        if (!isOneDay) second('Shorten Leave', _shorten),
      ],
    ];
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Leave Details')),
      body: _isLoading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(_error!, style: const TextStyle(color: Colors.red)),
                      const SizedBox(height: 8),
                      FilledButton(
                          onPressed: _load, child: const Text('Retry')),
                    ],
                  ),
                )
              : RefreshIndicator(onRefresh: _load, child: _buildLeave()),
    );
  }

  Widget _buildLeave() {
    final leave = _leave;
    final employee = leave['employee'] as Map<String, dynamic>?;
    final balance = leave['balance'] as Map<String, dynamic>?;
    final asksToCancel =
        leave['status'] == 'APPROVED' && leave['cancelRequestedAt'] != null;
    final decision = {
      'APPROVED': (leave['reviewer'], leave['reviewedAt'], leave['reviewNote']),
      'REJECTED': (leave['reviewer'], leave['reviewedAt'], leave['reviewNote']),
      'CANCELLED': (
        leave['canceller'],
        leave['cancelledAt'],
        leave['cancelReason']
      ),
    }[leave['status']];
    final actions = _actions();

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Card(
          child: Column(
            children: [
              ListTile(
                title: Text(personName(employee)),
                subtitle: Text('${employee?['department'] ?? '--'}'),
                trailing: StatusBadge(status: leave['status'] as String),
              ),
              ListTile(
                title: const Text('Leave Type'),
                subtitle: Text(leaveTypeName(leave['type'])),
              ),
              ListTile(
                title: const Text('Dates'),
                subtitle: Text(leavePeriod(leave)),
              ),
              if (balance != null)
                ListTile(
                  title: Text('Balance ${balance['year']}'),
                  subtitle: Text(
                    '${daysText(balance['available'])} left'
                    '${(balance['pending'] as num? ?? 0) > 0 ? ', without ${dayCount(balance['pending'])} waiting for approval' : ''}',
                  ),
                ),
              if (leave['reason'] != null)
                ListTile(
                  title: const Text('Reason'),
                  subtitle: Text('${leave['reason']}'),
                ),
              ListTile(
                title: const Text('Applied'),
                subtitle: Text(formatIstDateTime(leave['createdAt'])),
              ),
              if (decision case (final by, final at, final note))
                ListTile(
                  title: Text(leave['status'] == 'CANCELLED'
                      ? 'Cancelled By'
                      : 'Reviewed By'),
                  subtitle: Text(
                    '${(by as Map<String, dynamic>?)?['name'] ?? '--'} • ${formatIstDateTime(at)}'
                    '${note != null ? '\n$note' : ''}',
                  ),
                ),
            ],
          ),
        ),
        if (asksToCancel) ...[
          const SizedBox(height: 12),
          Card(
            color: Colors.amber.shade50,
            child: ListTile(
              leading: const Icon(Icons.event_busy, color: Colors.orange),
              title: const Text('Asked to Cancel'),
              subtitle: Text('${leave['cancelRequestReason'] ?? ''}'),
            ),
          ),
        ],
        if (_isOwn && _isHrOrAdmin && leave['status'] == 'PENDING') ...[
          const SizedBox(height: 12),
          const Text(
              'Another HR user or an admin must decide about your leave.'),
        ],
        for (final action in actions) ...[const SizedBox(height: 12), action],
        if (_isSubmitting) ...[
          const SizedBox(height: 8),
          const Center(child: Text('Saving...')),
        ],
        const SizedBox(height: 16),
        const Text(
          'History',
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 8),
        for (final entry in leave['history'] as List<dynamic>? ?? [])
          Card(child: _buildEvent(entry as Map<String, dynamic>)),
      ],
    );
  }

  Widget _buildEvent(Map<String, dynamic> event) {
    final showsDates =
        const {'LEAVE_SUBMITTED', 'LEAVE_SHORTENED'}.contains(event['action']);
    return ListTile(
      title: Text(_eventNames[event['action']] ?? '${event['action']}'),
      subtitle: Text(
        [
          '${event['by']} • ${formatIstDateTime(event['at'])}',
          if (showsDates && event['startDate'] != null)
            '${leaveDates(event)} • ${daysText(event['days'])}',
          if (event['note'] != null) event['note'],
        ].join('\n'),
      ),
    );
  }
}
