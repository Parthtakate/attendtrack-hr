import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';
import '../../core/network/api_error_mapper.dart';
import 'leave_labels.dart';
import 'leaves_repository.dart';

/// Closes with `true` once the request has been sent.
class ApplyLeaveScreen extends ConsumerStatefulWidget {
  const ApplyLeaveScreen({super.key});

  @override
  ConsumerState<ApplyLeaveScreen> createState() => _ApplyLeaveScreenState();
}

class _ApplyLeaveScreenState extends ConsumerState<ApplyLeaveScreen> {
  static const _uuid = Uuid();

  final _reasonCtrl = TextEditingController();
  String _type = 'CASUAL';
  DateTime _start = DateUtils.dateOnly(DateTime.now());
  DateTime _end = DateUtils.dateOnly(DateTime.now());
  bool _isHalfDay = false;
  String _halfDaySession = 'FIRST_HALF';
  Map<String, dynamic>? _preview;
  String? _previewError;
  int _previewRequests = 0;
  bool _isSubmitting = false;
  String? _error;
  // Kept while nothing changes, so that a lost reply cannot create a second request.
  String _requestKey = _uuid.v4();

  @override
  void initState() {
    super.initState();
    _loadPreview();
  }

  @override
  void dispose() {
    _reasonCtrl.dispose();
    super.dispose();
  }

  void _change(VoidCallback change) {
    setState(() {
      change();
      if (_isHalfDay || _end.isBefore(_start)) _end = _start;
      _error = null;
      _requestKey = _uuid.v4();
    });
    _loadPreview();
  }

  Future<void> _loadPreview() async {
    final request = ++_previewRequests;
    setState(() {
      _preview = null;
      _previewError = null;
    });
    try {
      final preview = await ref.read(leavesRepositoryProvider).previewLeave(
            type: _type,
            startDate: isoDate(_start),
            endDate: isoDate(_end),
            isHalfDay: _isHalfDay,
          );
      if (mounted && request == _previewRequests) {
        setState(() => _preview = preview);
      }
    } catch (e) {
      if (mounted && request == _previewRequests) {
        setState(() => _previewError = ApiErrorMapper.toFriendlyMessage(e));
      }
    }
  }

  Future<void> _pickDate({required bool isStart}) async {
    final picked = await showDatePicker(
      context: context,
      initialDate: isStart ? _start : _end,
      // HR also accepts leave for days in the past.
      firstDate: isStart ? DateTime(_start.year - 1) : _start,
      lastDate: DateTime(_start.year + 1, 12, 31),
    );
    if (picked != null) {
      _change(() => isStart ? _start = picked : _end = picked);
    }
  }

  /// Why this cannot be sent, or null.
  String? get _problem {
    final preview = _preview;
    if (preview == null) return null;
    if (preview['days'] == 0) {
      return 'These dates are days off, so no leave is needed.';
    }
    for (final entry in preview['balances'] as List<dynamic>? ?? []) {
      final balance = entry as Map<String, dynamic>;
      if (balance['isSet'] != true) {
        return 'HR has not set up ${leaveTypeName(_type)} for ${balance['year']} yet.';
      }
      if ((balance['needed'] as num) > (balance['available'] as num)) {
        return 'Not enough ${leaveTypeName(_type)} for ${balance['year']}: '
            '${daysText(balance['available'])} left.';
      }
    }
    return null;
  }

  Future<void> _submit() async {
    if (_isSubmitting) return;
    final reason = _reasonCtrl.text.trim();
    if (reason.isEmpty) {
      setState(() => _error = 'Enter a reason.');
      return;
    }
    setState(() {
      _isSubmitting = true;
      _error = null;
    });
    try {
      await ref.read(leavesRepositoryProvider).applyLeave(
            type: _type,
            startDate: isoDate(_start),
            endDate: isoDate(_end),
            halfDaySession: _isHalfDay ? _halfDaySession : null,
            reason: reason,
            requestKey: _requestKey,
          );
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final problem = _problem;
    return Scaffold(
      appBar: AppBar(title: const Text('Apply Leave')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          DropdownButtonFormField<String>(
            initialValue: _type,
            items: [
              for (final type in [...paidLeaveTypes, 'UNPAID'])
                DropdownMenuItem(value: type, child: Text(leaveTypeName(type))),
            ],
            onChanged:
                _isSubmitting ? null : (v) => _change(() => _type = v ?? _type),
            decoration: const InputDecoration(
              labelText: 'Leave Type',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          CheckboxListTile(
            value: _isHalfDay,
            onChanged: _isSubmitting
                ? null
                : (v) => _change(() => _isHalfDay = v ?? false),
            title: const Text('Half-Day'),
            controlAffinity: ListTileControlAffinity.leading,
            contentPadding: EdgeInsets.zero,
          ),
          if (_isHalfDay)
            Wrap(
              spacing: 8,
              children: [
                for (final session in ['FIRST_HALF', 'SECOND_HALF'])
                  FilterChip(
                    label: Text(halfDayName(session)),
                    selected: _halfDaySession == session,
                    onSelected: _isSubmitting
                        ? null
                        : (_) => _change(() => _halfDaySession = session),
                  ),
              ],
            ),
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(
                '${_isHalfDay ? 'Date' : 'Start Date'}: ${isoDate(_start)}'),
            trailing: const Icon(Icons.calendar_today),
            onTap: _isSubmitting ? null : () => _pickDate(isStart: true),
          ),
          if (!_isHalfDay)
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text('End Date: ${isoDate(_end)}'),
              trailing: const Icon(Icons.calendar_today),
              onTap: _isSubmitting ? null : () => _pickDate(isStart: false),
            ),
          const SizedBox(height: 12),
          TextField(
            controller: _reasonCtrl,
            enabled: !_isSubmitting,
            maxLength: 500,
            minLines: 2,
            maxLines: 4,
            onChanged: (_) => _requestKey = _uuid.v4(),
            decoration: const InputDecoration(
              labelText: 'Reason',
              counterText: '',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          Card(child: _buildDuration()),
          for (final text in [problem, _error])
            if (text != null) ...[
              const SizedBox(height: 8),
              Text(text, style: const TextStyle(color: Colors.red)),
            ],
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _isSubmitting || _preview == null || problem != null
                ? null
                : _submit,
            child:
                Text(_isSubmitting ? 'Submitting...' : 'Submit Leave Request'),
          ),
        ],
      ),
    );
  }

  Widget _buildDuration() {
    final preview = _preview;
    if (_previewError != null) {
      return Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          children: [
            Text(_previewError!, style: const TextStyle(color: Colors.red)),
            const SizedBox(height: 8),
            FilledButton(onPressed: _loadPreview, child: const Text('Retry')),
          ],
        ),
      );
    }
    if (preview == null) {
      return const ListTile(title: Text('Counting the days...'));
    }
    final daysOff = preview['daysOff'] as int? ?? 0;
    final left = [
      for (final entry in preview['balances'] as List<dynamic>? ?? [])
        if (entry['isSet'] == true)
          '${daysText(entry['available'])} left in ${entry['year']}',
    ];
    final details = [
      if (daysOff > 0 && preview['days'] != 0)
        '${daysText(daysOff)} off (weekly off or holiday) not counted',
      if (_type == 'UNPAID') 'Unpaid leave is deducted from the salary',
      ...left,
    ];
    return ListTile(
      title: Text('Leave Duration: ${daysText(preview['days'])}'),
      subtitle: details.isEmpty ? null : Text(details.join('\n')),
    );
  }
}
