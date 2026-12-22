import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:attendtrack/core/notifications/fcm_notification_service.dart';
import 'package:attendtrack/core/update/force_update_screen.dart';

void main() {
  test('isVersionOutdated compares semver correctly', () {
    expect(isVersionOutdated('1.0.0', '1.2.0'), isTrue);
    expect(isVersionOutdated('1.2.0', '1.2.0'), isFalse);
    expect(isVersionOutdated('1.3.0', '1.2.0'), isFalse);
  });

  test('resolveRouteForNotification respects role-based navigation', () {
    expect(
      FcmNotificationService.resolveRouteForNotification(
        role: 'EMPLOYEE',
        data: {'leaveId': 'lv-1'},
      ),
      '/leaves',
    );
    expect(
      FcmNotificationService.resolveRouteForNotification(
        role: 'ADMIN',
        data: {'batchId': 'b-1'},
      ),
      '/payroll',
    );
    expect(
      FcmNotificationService.resolveRouteForNotification(
        role: 'EMPLOYEE',
        data: {'batchId': 'b-1'},
      ),
      '/attendance',
    );
  });

  testWidgets('ForceUpdateScreen displays message and Update Now button',
      (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: ForceUpdateScreen(
          minVersion: '1.2.0',
          message: 'Please update to v1.2.0',
          updateUrl: 'https://appdistribution.firebase.dev/i/example',
        ),
      ),
    );

    expect(find.text('Update Required'), findsOneWidget);
    expect(find.text('Please update to v1.2.0'), findsOneWidget);
    expect(find.text('Update Now'), findsOneWidget);
  });
}
