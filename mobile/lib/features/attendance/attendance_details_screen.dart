import 'package:flutter/material.dart';
import '../../shared/ist_time.dart';
import '../../shared/widgets/status_badge.dart';

class AttendanceDetailsScreen extends StatelessWidget {
  const AttendanceDetailsScreen({super.key, required this.record});

  final Map<String, dynamic> record;

  @override
  Widget build(BuildContext context) {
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
