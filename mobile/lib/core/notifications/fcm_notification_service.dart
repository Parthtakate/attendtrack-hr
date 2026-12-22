import 'package:dio/dio.dart';
import 'package:firebase_messaging/firebase_messaging.dart';

class FcmNotificationService {
  FcmNotificationService(this._dio);

  final Dio _dio;

  static String resolveRouteForNotification({
    required String role,
    required Map<String, dynamic> data,
  }) {
    if (data.containsKey('leaveId')) {
      return '/leaves';
    }
    if (data.containsKey('batchId') && (role == 'ADMIN' || role == 'HR')) {
      return '/payroll';
    }
    return '/attendance';
  }

  Future<void> initialize({
    required String userRole,
    required void Function(String route) onNavigate,
  }) async {
    final messaging = FirebaseMessaging.instance;
    await messaging.requestPermission(alert: true, badge: true, sound: true);

    final token = await messaging.getToken();
    if (token != null) {
      await _registerToken(token);
    }

    messaging.onTokenRefresh.listen(_registerToken);

    FirebaseMessaging.onMessage.listen((_) {
      // Foreground notification received; UI can refresh badge/state.
    });

    FirebaseMessaging.onMessageOpenedApp.listen((message) {
      final route = resolveRouteForNotification(
        role: userRole,
        data: message.data,
      );
      onNavigate(route);
    });

    final initialMessage = await messaging.getInitialMessage();
    if (initialMessage != null) {
      final route = resolveRouteForNotification(
        role: userRole,
        data: initialMessage.data,
      );
      onNavigate(route);
    }
  }

  Future<void> _registerToken(String token) async {
    try {
      await _dio.post<void>('/auth/fcm-token', data: {'fcmToken': token});
    } catch (_) {
      // Non-blocking; will retry on next token refresh or launch.
    }
  }
}
