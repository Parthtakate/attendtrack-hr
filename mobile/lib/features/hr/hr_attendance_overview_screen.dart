import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import '../../shared/ist_time.dart';
import '../../shared/widgets/missing_location_warning.dart';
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

  /// Today in India. Everyone who is checked in today fits in one page.
  final _today = istDateString();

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
          .getAttendanceHistory(date: _today, limit: 100);
      if (mounted) setState(() => _records = list);
    } catch (e) {
      if (mounted) setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('HR Attendance Overview'),
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(24),
          child: Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Text('Today, $_today', style: const TextStyle(fontSize: 13)),
          ),
        ),
      ),
      body: _isLoading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(child: Text(_error!, style: const TextStyle(color: Colors.red)))
              : _records.isEmpty
                  ? const Center(child: Text('No attendance records for today.'))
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
                          final checkIn = formatIstTime(r['checkInAt']);
                          final checkOut = formatIstTime(r['checkOutAt']);
                          final noLocationSince = r['noLocationSince'] as Object?;
                          return Card(
                            child: ListTile(
                              title: Text('$name ($code)'),
                              subtitle: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    '$dept • $desig\n'
                                    '$dateStr • In: $checkIn • Out: $checkOut',
                                  ),
                                  if (noLocationSince != null)
                                    MissingLocationWarning(since: noLocationSince),
                                ],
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
