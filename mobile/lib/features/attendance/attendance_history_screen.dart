import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import '../../shared/widgets/status_badge.dart';
import 'attendance_details_screen.dart';
import 'attendance_repository.dart';

class AttendanceHistoryScreen extends ConsumerStatefulWidget {
  const AttendanceHistoryScreen({super.key, required this.employeeId});

  /// Needed for HR and supervisors, who would otherwise see the records of others.
  final String employeeId;

  @override
  ConsumerState<AttendanceHistoryScreen> createState() =>
      _AttendanceHistoryScreenState();
}

class _AttendanceHistoryScreenState
    extends ConsumerState<AttendanceHistoryScreen> {
  int _month = DateTime.now().month;
  int _year = DateTime.now().year;
  bool _isLoading = true;
  String? _error;
  List<Map<String, dynamic>> _items = [];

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
          .read(attendanceRepositoryProvider)
          .getAttendanceHistory(
            employeeId: widget.employeeId,
            month: _month,
            year: _year,
          );
      if (mounted) setState(() => _items = list);
    } catch (e) {
      if (mounted) setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Attendance History')),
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
                    (i) => DropdownMenuItem(
                      value: i + 1,
                      child: Text('Month ${i + 1}'),
                    ),
                  ),
                  onChanged: (v) {
                    if (v != null) {
                      setState(() => _month = v);
                      _load();
                    }
                  },
                ),
                const SizedBox(width: 12),
                DropdownButton<int>(
                  value: _year,
                  items: [2025, 2026, 2027]
                      .map((y) => DropdownMenuItem(value: y, child: Text('$y')))
                      .toList(),
                  onChanged: (v) {
                    if (v != null) {
                      setState(() => _year = v);
                      _load();
                    }
                  },
                ),
              ],
            ),
            const SizedBox(height: 12),
            Expanded(
              child: _isLoading
                  ? const Center(child: CircularProgressIndicator())
                  : _error != null
                      ? Center(
                          child: Text(
                            _error!,
                            style: const TextStyle(color: Colors.red),
                          ),
                        )
                      : _items.isEmpty
                          ? const Center(
                              child: Text('No attendance records for this month.'),
                            )
                          : RefreshIndicator(
                              onRefresh: _load,
                              child: ListView.builder(
                                itemCount: _items.length,
                                itemBuilder: (ctx, i) {
                                  final item = _items[i];
                                  final dateStr =
                                      (item['date'] as String).substring(0, 10);
                                  final status = item['status'] as String;
                                  final checkIn = item['checkInAt'] as String?;
                                  final checkOut = item['checkOutAt'] as String?;
                                  final workMin = item['workDurationMin'] as int?;
                                  String fmtTime(String? iso) {
                                    if (iso == null) return '--';
                                    final dt = DateTime.parse(iso).toLocal();
                                    return '${dt.hour.toString().padLeft(2, '0')}:${dt.minute.toString().padLeft(2, '0')}';
                                  }
                                  return Card(
                                    child: ListTile(
                                      title: Text(dateStr),
                                      subtitle: Text(
                                        'In: ${fmtTime(checkIn)} | '
                                        'Out: ${fmtTime(checkOut)}'
                                        '${workMin != null ? ' • ${workMin}m' : ''}',
                                      ),
                                      trailing: StatusBadge(status: status),
                                      onTap: () => Navigator.push(
                                        context,
                                        MaterialPageRoute(
                                          builder: (_) =>
                                              AttendanceDetailsScreen(record: item),
                                        ),
                                      ),
                                    ),
                                  );
                                },
                              ),
                            ),
            ),
          ],
        ),
      ),
    );
  }
}
