import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../shared/widgets/status_badge.dart';
import '../attendance/attendance_details_screen.dart';
import '../attendance/attendance_repository.dart';

class SupervisorTeamAttendanceScreen extends ConsumerStatefulWidget {
  const SupervisorTeamAttendanceScreen({super.key});

  @override
  ConsumerState<SupervisorTeamAttendanceScreen> createState() =>
      _SupervisorTeamAttendanceScreenState();
}

class _SupervisorTeamAttendanceScreenState
    extends ConsumerState<SupervisorTeamAttendanceScreen> {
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
      if (mounted) setState(() => _error = 'Failed to load team attendance: $e');
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Team Attendance')),
      body: _isLoading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(
                  child: Text(_error!, style: const TextStyle(color: Colors.red)),
                )
              : _records.isEmpty
                  ? const Center(
                      child: Text('No team attendance records found.'),
                    )
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: ListView.builder(
                        padding: const EdgeInsets.all(16),
                        itemCount: _records.length,
                        itemBuilder: (ctx, i) {
                          final r = _records[i];
                          return Card(
                            child: ListTile(
                              title: Text('Employee: ${r['employeeId']}'),
                              subtitle: Text(
                                '${(r['date'] as String).substring(0, 10)} • '
                                'In: ${(r['checkInAt'] as String?)?.substring(11, 16) ?? '--'}',
                              ),
                              trailing: StatusBadge(status: r['status'] as String),
                              onTap: () => Navigator.push(
                                context,
                                MaterialPageRoute(
                                  builder: (_) =>
                                      AttendanceDetailsScreen(record: r),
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
