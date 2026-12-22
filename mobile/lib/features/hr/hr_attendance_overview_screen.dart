import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../shared/widgets/status_badge.dart';
import '../attendance/attendance_details_screen.dart';
import '../attendance/attendance_repository.dart';

class HrAttendanceOverviewScreen extends ConsumerStatefulWidget {
  const HrAttendanceOverviewScreen({super.key});

  @override
  ConsumerState<HrAttendanceOverviewScreen> createState() =>
      _HrAttendanceOverviewScreenState();
}

class _HrAttendanceOverviewScreenState
    extends ConsumerState<HrAttendanceOverviewScreen> {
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
      final list = await ref
          .read(attendanceRepositoryProvider)
          .getAttendanceHistory(
            month: DateTime.now().month,
            year: DateTime.now().year,
          );
      if (mounted) setState(() => _records = list);
    } catch (e) {
      if (mounted) setState(() => _error = 'Failed to load attendance: $e');
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('HR Attendance Overview')),
      body: _isLoading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(child: Text(_error!, style: const TextStyle(color: Colors.red)))
              : _records.isEmpty
                  ? const Center(child: Text('No attendance records found.'))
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
                          final desig = emp?['designation'] as String? ?? '--';
                          final dateStr = (r['date'] as String?)?.substring(0, 10) ?? '--';
                          String fmtIst(dynamic iso) {
                            if (iso == null) return '--';
                            final dt = DateTime.tryParse(iso.toString());
                            if (dt == null) return '--';
                            final ist = dt.toUtc().add(const Duration(hours: 5, minutes: 30));
                            final hh = ist.hour.toString().padLeft(2, '0');
                            final mm = ist.minute.toString().padLeft(2, '0');
                            return '$hh:$mm';
                          }
                          final checkIn = fmtIst(r['checkInAt']);
                          final checkOut = fmtIst(r['checkOutAt']);
                          return Card(
                            child: ListTile(
                              title: Text('$name ($code)'),
                              subtitle: Text(
                                '$dept • $desig\n'
                                '$dateStr • In: $checkIn • Out: $checkOut',
                              ),
                              isThreeLine: true,
                              trailing: StatusBadge(status: r['status'] as String),
                              onTap: () => Navigator.push(
                                context,
                                MaterialPageRoute(
                                  builder: (_) => AttendanceDetailsScreen(record: r),
                                ),
                              ),
                            ),
                          );
                        },
                      ),
                    ),
    );
  }
}
