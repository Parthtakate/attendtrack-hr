import 'dart:async';
import 'package:dio/dio.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:geolocator/geolocator.dart';
import 'package:uuid/uuid.dart';

@pragma('vm:entry-point')
void startLocationCallback() {
  FlutterForegroundTask.setTaskHandler(LocationTaskHandler());
}

class LocationTaskHandler extends TaskHandler {
  static const _uuid = Uuid();
  String? _attendanceId;
  String? _baseUrl;
  String? _accessToken;

  @override
  Future<void> onStart(DateTime timestamp, TaskStarter starter) async {
    _attendanceId = await FlutterForegroundTask.getData<String>(key: 'attendanceId');
    _baseUrl = await FlutterForegroundTask.getData<String>(key: 'baseUrl');
    _accessToken = await FlutterForegroundTask.getData<String>(key: 'accessToken');
  }

  @override
  void onRepeatEvent(DateTime timestamp) {
    unawaited(_sendLocationPing());
  }

  Future<void> _sendLocationPing() async {
    if (_attendanceId == null || _baseUrl == null || _accessToken == null) {
      return;
    }

    try {
      final serviceEnabled = await Geolocator.isLocationServiceEnabled();
      if (!serviceEnabled) return;

      final permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied ||
          permission == LocationPermission.deniedForever) {
        return;
      }

      final position = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: Duration(seconds: 20),
        ),
      );

      if (position.accuracy > 100) return;

      final dio = Dio(BaseOptions(baseUrl: _baseUrl!));
      await dio.post<void>(
        '/location/ping',
        data: {
          'attendanceId': _attendanceId,
          'lat': position.latitude,
          'lng': position.longitude,
          'accuracy': position.accuracy,
          'clientAt': DateTime.now().toUtc().toIso8601String(),
        },
        options: Options(
          headers: {
            'Authorization': 'Bearer $_accessToken',
            'x-idempotency-key': _uuid.v4(),
          },
        ),
      );
    } catch (_) {
      // Next hourly cycle will retry; server-side 90-min health check alerts if needed.
    }
  }

  @override
  Future<void> onDestroy(DateTime timestamp) async {}
}

class ForegroundLocationService {
  static void init() {
    FlutterForegroundTask.init(
      androidNotificationOptions: AndroidNotificationOptions(
        channelId: 'attendtrack_location_channel',
        channelName: 'AttendTrack Location Service',
        channelDescription: 'Hourly location telemetry while checked in',
        channelImportance: NotificationChannelImportance.LOW,
        priority: NotificationPriority.LOW,
      ),
      iosNotificationOptions: const IOSNotificationOptions(
        showNotification: true,
        playSound: false,
      ),
      foregroundTaskOptions: ForegroundTaskOptions(
        eventAction: ForegroundTaskEventAction.repeat(1800000), // 30 minutes
        autoRunOnBoot: true,
        allowWakeLock: true,
        allowWifiLock: true,
      ),
    );
  }

  static Future<void> start({
    required String attendanceId,
    required String baseUrl,
    required String accessToken,
  }) async {
    await FlutterForegroundTask.saveData(key: 'attendanceId', value: attendanceId);
    await FlutterForegroundTask.saveData(key: 'baseUrl', value: baseUrl);
    await FlutterForegroundTask.saveData(key: 'accessToken', value: accessToken);

    if (await FlutterForegroundTask.isRunningService) {
      await FlutterForegroundTask.restartService();
      return;
    }

    await FlutterForegroundTask.startService(
      notificationTitle: 'AttendTrack HR',
      notificationText: 'AttendTrack is tracking your location',
      callback: startLocationCallback,
    );
  }

  static Future<void> stop() async {
    if (await FlutterForegroundTask.isRunningService) {
      await FlutterForegroundTask.stopService();
    }
  }
}
