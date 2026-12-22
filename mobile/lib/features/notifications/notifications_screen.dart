import 'package:flutter/material.dart';

class InAppNotificationItem {
  const InAppNotificationItem({
    required this.title,
    required this.body,
    required this.receivedAt,
  });

  final String title;
  final String body;
  final DateTime receivedAt;
}

class NotificationsScreen extends StatelessWidget {
  const NotificationsScreen({
    super.key,
    this.notifications = const [],
  });

  final List<InAppNotificationItem> notifications;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Notifications')),
      body: notifications.isEmpty
          ? const Center(
              child: Text('No notifications yet.'),
            )
          : ListView.builder(
              padding: const EdgeInsets.all(16),
              itemCount: notifications.length,
              itemBuilder: (ctx, i) {
                final item = notifications[i];
                return Card(
                  child: ListTile(
                    leading: const Icon(Icons.notifications),
                    title: Text(item.title),
                    subtitle: Text(
                      '${item.body}\n${item.receivedAt.toLocal()}',
                    ),
                  ),
                );
              },
            ),
    );
  }
}
