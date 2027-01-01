import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import '../../shared/ist_time.dart';
import '../attendance/attendance_repository.dart';
import '../payroll/payroll_labels.dart';

/// Where HR adds the check-out that an employee forgot.
class HrMissedCheckOutsScreen extends ConsumerStatefulWidget {
  const HrMissedCheckOutsScreen({super.key, required this.currentUserId});

  final String currentUserId;

  @override
  ConsumerState<HrMissedCheckOutsScreen> createState() =>
      _HrMissedCheckOutsScreenState();
}

class _HrMissedCheckOutsScreenState
    extends ConsumerState<HrMissedCheckOutsScreen> {
  bool _isLoading = true;
  String? _error;
  List<Map<String, dynamic>> _records = [];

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
      final list =
          await ref.read(attendanceRepositoryProvider).getMissedCheckOuts();
      if (mounted) setState(() => _records = list);
    } catch (e) {
      if (mounted) setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  String? _inputProblem({
    required DateTime checkInAt,
    required DateTime? checkOutAt,
    required String reason,
  }) {
    if (checkOutAt == null) return 'Select the check-out time.';
    if (!checkOutAt.isAfter(checkInAt)) {
      return 'Check-out must be after the check-in.';
    }
    if (checkOutAt.isAfter(DateTime.now())) {
      return 'Check-out cannot be in the future.';
    }
    return reason.trim().isEmpty ? 'Enter a reason.' : null;
  }

  Future<void> _correct(Map<String, dynamic> record, String name) async {
    final checkIn = formatIstDateTime(record['checkInAt']);
    final checkInDate = DateTime.parse(checkIn.substring(0, 10));
    final reasonController = TextEditingController();
    var date = checkInDate;
    TimeOfDay? time;
    String? inputError;

    DateTime? checkOutAt() =>
        time == null ? null : utcFromIst(date, time!.hour, time!.minute);

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          title: Text('Add check-out for $name'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Check-in: $checkIn'),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('Date: ${date.toIso8601String().substring(0, 10)}'),
                  trailing: const Icon(Icons.calendar_today),
                  onTap: () async {
                    final picked = await showDatePicker(
                      context: ctx,
                      initialDate: date,
                      firstDate: checkInDate,
                      // A night shift ends on the next day.
                      lastDate: checkInDate.add(const Duration(days: 1)),
                    );
                    if (picked != null) {
                      setDialogState(() {
                        date = picked;
                        inputError = null;
                      });
                    }
                  },
                ),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('Time: ${time?.format(ctx) ?? 'Not set'}'),
                  trailing: const Icon(Icons.access_time),
                  onTap: () async {
                    final picked = await showTimePicker(
                      context: ctx,
                      initialTime: time ?? const TimeOfDay(hour: 18, minute: 0),
                    );
                    if (picked != null) {
                      setDialogState(() {
                        time = picked;
                        inputError = null;
                      });
                    }
                  },
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: reasonController,
                  decoration: const InputDecoration(labelText: 'Reason'),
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
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () {
                final problem = _inputProblem(
                  checkInAt: DateTime.parse(record['checkInAt'] as String),
                  checkOutAt: checkOutAt(),
                  reason: reasonController.text,
                );
                if (problem != null) {
                  setDialogState(() => inputError = problem);
                  return;
                }
                Navigator.pop(ctx, true);
              },
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );

    if (saved != true || !mounted) return;
    try {
      final result =
          await ref.read(attendanceRepositoryProvider).correctCheckOut(
                attendanceId: record['id'] as String,
                checkOutAt: checkOutAt()!,
                reason: reasonController.text.trim(),
              );
      await _load();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Check-out saved.')),
        );
        await showPayrollFinalizedNotice(context, result);
      }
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
      appBar: AppBar(title: const Text('Missed Check-Outs')),
      body: _isLoading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(child: Text(_error!, style: const TextStyle(color: Colors.red)))
              : _records.isEmpty
                  ? const Center(child: Text('No missed check-outs.'))
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: ListView.builder(
                        padding: const EdgeInsets.all(16),
                        itemCount: _records.length,
                        itemBuilder: (ctx, i) {
                          final r = _records[i];
                          final emp = r['employee'] as Map<String, dynamic>?;
                          final name = emp?['name'] as String? ?? 'Unavailable Employee';
                          final code = emp?['employeeCode'] as String? ?? '--';
                          final dept = emp?['department'] as String? ?? '--';
                          final isOwn = r['employeeId'] == widget.currentUserId;
                          return Card(
                            child: ListTile(
                              title: Text('$name ($code)'),
                              subtitle: Text(
                                '$dept\nIn: ${formatIstDateTime(r['checkInAt'])}'
                                '${isOwn ? '\nAnother HR user or an admin must correct this.' : ''}',
                              ),
                              isThreeLine: true,
                              trailing: isOwn ? null : const Icon(Icons.edit),
                              onTap: isOwn ? null : () => _correct(r, name),
                            ),
                          );
                        },
                      ),
                    ),
    );
  }
}
