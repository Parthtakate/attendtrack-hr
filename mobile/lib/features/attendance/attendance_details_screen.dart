import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/services/foreground_location_service.dart';
import '../../shared/ist_time.dart';
import '../../shared/widgets/status_badge.dart';
import '../auth/auth_repository.dart';
import '../location/location_timeline_screen.dart';

class AttendanceDetailsScreen extends ConsumerWidget {
  const AttendanceDetailsScreen({super.key, required this.record});

  final Map<String, dynamic> record;

  /// The phone sends its location until the check-out.
  bool get _isCheckedIn {
    final checkInAt = DateTime.tryParse(record['checkInAt']?.toString() ?? '');
    return checkInAt != null &&
        record['checkOutAt'] == null &&
        const {'PRESENT', 'LATE'}.contains(record['status']) &&
        !ForegroundLocationService.isShiftOver(checkInAt);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final user = ref.watch(currentUserProvider);
    final employee = record['employee'] as Map<String, dynamic>?;
    final employeeId = record['employeeId'] as String?;
    final dateStr = (record['date'] as String? ?? '').substring(0, 10);
    final status = record['status'] as String? ?? 'UNKNOWN';
    final checkInAt = record['checkInAt'] as String?;
    final checkOutAt = record['checkOutAt'] as String?;
    final workMin = record['workDurationMin'] as int?;

    return Scaffold(
      appBar: AppBar(title: Text('Attendance • $dateStr')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: ListTile(
              title: const Text('Status'),
              trailing: StatusBadge(status: status),
            ),
          ),
          const SizedBox(height: 12),
          Card(
            child: Column(
              children: [
                ListTile(
                  leading: const Icon(Icons.login, color: Colors.green),
                  title: const Text('Check-In'),
                  subtitle: Text(
                    'Time: ${formatIstDateTime(checkInAt)}\n'
                    'GPS: ${record['checkInLat']}, ${record['checkInLng']}',
                  ),
                ),
                const Divider(height: 1),
                ListTile(
                  leading: const Icon(Icons.logout, color: Colors.red),
                  title: const Text('Check-Out'),
                  subtitle: Text(
                    checkOutAt != null
                        ? 'Time: ${formatIstDateTime(checkOutAt)}\nGPS: ${record['checkOutLat']}, ${record['checkOutLng']}'
                        : 'Not checked out yet',
                  ),
                ),
                if (_isCheckedIn && user != null && employeeId != null) ...[
                  const Divider(height: 1),
                  ListTile(
                    leading: const Icon(Icons.my_location, color: Colors.orange),
                    title: const Text('Current Location'),
                    subtitle: const Text('Show on the map'),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => LocationTimelineScreen(
                          currentUserId: user.id,
                          currentUserRole: user.role,
                          employeeId: employeeId,
                          employeeLabel: employee == null
                              ? null
                              : '${employee['name']} (${employee['employeeCode'] ?? '--'})',
                          date: DateTime.parse(dateStr),
                        ),
                      ),
                    ),
                  ),
                ],
                if (workMin != null) ...[
                  const Divider(height: 1),
                  ListTile(
                    leading: const Icon(Icons.timer),
                    title: const Text('Work Duration'),
                    subtitle: Text('${(workMin / 60).toStringAsFixed(1)} hrs ($workMin min)'),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}
