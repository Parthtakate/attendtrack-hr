import 'dart:async';
import 'package:dio/dio.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import 'package:uuid/uuid.dart';
import '../network/dio_client.dart';

@pragma('vm:entry-point')
void startLocationCallback() {
  FlutterForegroundTask.setTaskHandler(LocationTaskHandler());
}

class LocationTaskHandler extends TaskHandler {
  static const _uuid = Uuid();

  /// How long after a failed location reading the next try is; up to
  /// [_maxTriesPerCycle] tries in each 30-minute cycle. Tests shorten it.
  static Duration retryAfter = const Duration(minutes: 2);
  static const _maxTriesPerCycle = 5;
  Timer? _retry;
  int _failedTries = 0;
  // Tracking runs apart from the app's screens, so it needs its own API client.
  final _container = ProviderContainer();
  String? _attendanceId;
  String? _baseUrl;
  String? _accessToken;
  DateTime? _checkInAt;
  StreamSubscription<ServiceStatus>? _locationSwitch;

  @override
  Future<void> onStart(DateTime timestamp, TaskStarter starter) async {
    _attendanceId = await FlutterForegroundTask.getData<String>(key: 'attendanceId');
    _baseUrl = await FlutterForegroundTask.getData<String>(key: 'baseUrl');
    _accessToken = await FlutterForegroundTask.getData<String>(key: 'accessToken');
    _checkInAt = DateTime.tryParse(
      await FlutterForegroundTask.getData<String>(key: 'checkInAt') ?? '',
    );
    // Android restarts tracking by itself, also when the shift is over by then.
    if (_isShiftOver) {
      unawaited(_stop());
      return;
    }
    _container.read(accessTokenProvider.notifier).state = _accessToken;
    final deviceId = await FlutterForegroundTask.getData<String>(key: 'deviceId');
    if (deviceId != null) {
      _container.read(deviceIdProvider.notifier).state = deviceId;
    }
    _locationSwitch = Geolocator.getServiceStatusStream().listen(
      (_) => ForegroundLocationService.updateNotification(),
      onError: (_) {},
    );
    // Android restarts tracking when precise location is switched off. Not awaited,
    // because the pings only begin when this method is done.
    unawaited(ForegroundLocationService.updateNotification());
  }

  @override
  void onRepeatEvent(DateTime timestamp) {
    if (_isShiftOver) {
      unawaited(_stop());
      return;
    }
    _failedTries = 0;
    _retry?.cancel();
    unawaited(ForegroundLocationService.updateNotification());
    unawaited(_sendLocationPing());
  }

  bool get _isShiftOver =>
      _checkInAt != null && ForegroundLocationService.isShiftOver(_checkInAt!);

  Future<void> _stop() async {
    try {
      // A new check-in may have taken over the tracking in the meantime.
      if (_attendanceId != null &&
          await ForegroundLocationService.isTracking(_attendanceId!)) {
        await ForegroundLocationService.stop();
      }
    } catch (_) {
      // The next cycle will retry.
    }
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

      final Position position;
      try {
        position = await Geolocator.getCurrentPosition(
          locationSettings: const LocationSettings(
            accuracy: LocationAccuracy.high,
            timeLimit: Duration(seconds: 20),
          ),
        );
      } catch (_) {
        // No GPS fix, for example indoors. Waiting 30 minutes would raise a
        // false "no location" alert on the server.
        _retryLater();
        return;
      }

      if (position.accuracy > 100) {
        _retryLater();
        return;
      }

      // The access token expires between pings; this client renews it when needed.
      final dio = _container.read(dioClientProvider)..options.baseUrl = _baseUrl!;
      await dio.post<void>(
        '/location/ping',
        data: {
          'attendanceId': _attendanceId,
          'lat': position.latitude,
          'lng': position.longitude,
          'accuracy': position.accuracy,
          'clientAt': DateTime.now().toUtc().toIso8601String(),
        },
        options: Options(headers: {'x-idempotency-key': _uuid.v4()}),
      );
    } on DioException catch (e) {
      // Checked out by HR, or open for too long: no location is accepted any more.
      final status = e.response?.statusCode;
      if (status == 409) {
        await _stop();
      } else if (status == null || status >= 500) {
        // No connection, or the server failed: worth trying again soon.
        _retryLater();
      }
    } catch (_) {
      _retryLater();
    }
  }

  void _retryLater() {
    if (_failedTries >= _maxTriesPerCycle) return;
    _failedTries++;
    _retry?.cancel();
    _retry = Timer(retryAfter, () {
      if (_isShiftOver) return;
      unawaited(_sendLocationPing());
    });
  }

  @override
  Future<void> onDestroy(DateTime timestamp) async {
    _retry?.cancel();
    await _locationSwitch?.cancel();
    _container.dispose();
  }
}

class ForegroundLocationService {
  /// Also shown to employees, on the tracking status screen.
  static const intervalMinutes = 30;

  /// A shift that is open for longer is a forgotten check-out, so tracking ends.
  /// The server uses the same limit. Also shown to employees.
  static const maxShiftHours = 16;

  static bool isShiftOver(DateTime checkInAt) =>
      DateTime.now().difference(checkInAt) > const Duration(hours: maxShiftHours);

  static const approximateOnlyMessage =
      'Precise location is off, so your location is not recorded. '
      'Enable it in app settings.';

  static const locationOffMessage =
      'Location services are disabled, so your location is not recorded. '
      'Please enable GPS.';

  static const _trackingMessage = 'AttendTrack is tracking your location';
  static const _notificationKey = 'notificationText';

  static void init() {
    FlutterForegroundTask.init(
      androidNotificationOptions: AndroidNotificationOptions(
        channelId: 'attendtrack_location_channel',
        channelName: 'AttendTrack Location Service',
        channelDescription:
            'Location telemetry every $intervalMinutes minutes while checked in',
        channelImportance: NotificationChannelImportance.LOW,
        priority: NotificationPriority.LOW,
      ),
      iosNotificationOptions: const IOSNotificationOptions(
        showNotification: true,
        playSound: false,
      ),
      foregroundTaskOptions: ForegroundTaskOptions(
        eventAction: ForegroundTaskEventAction.repeat(intervalMinutes * 60 * 1000),
        // Android blocks location tracking started at boot without "Allow all the time",
        // and the app would crash.
        autoRunOnBoot: false,
        allowWakeLock: true,
        allowWifiLock: true,
      ),
    );
  }

  static Future<void> start({
    required String attendanceId,
    required String baseUrl,
    required String accessToken,
    required String deviceId,
    required DateTime checkInAt,
  }) async {
    // Android closes the app if tracking starts without this permission, or while
    // the app is off screen.
    final permission = await Geolocator.checkPermission();
    if (permission != LocationPermission.always &&
        permission != LocationPermission.whileInUse) {
      throw const PermissionDeniedException('Location permission denied.');
    }
    await _askToShowNotification();
    final state = WidgetsBinding.instance.lifecycleState;
    if (state == AppLifecycleState.hidden || state == AppLifecycleState.paused) {
      throw StateError('The app is off screen.');
    }

    await FlutterForegroundTask.saveData(key: 'attendanceId', value: attendanceId);
    await FlutterForegroundTask.saveData(key: 'baseUrl', value: baseUrl);
    await FlutterForegroundTask.saveData(key: 'accessToken', value: accessToken);
    await FlutterForegroundTask.saveData(key: 'deviceId', value: deviceId);
    await FlutterForegroundTask.saveData(
      key: 'checkInAt',
      value: checkInAt.toUtc().toIso8601String(),
    );

    if (await FlutterForegroundTask.isRunningService) {
      _throwIfFailed(await FlutterForegroundTask.restartService());
      return;
    }

    await FlutterForegroundTask.saveData(
      key: _notificationKey,
      value: _trackingMessage,
    );
    _throwIfFailed(
      await FlutterForegroundTask.startService(
        notificationTitle: 'AttendTrack HR',
        notificationText: _trackingMessage,
        callback: startLocationCallback,
      ),
    );
  }

  /// With only approximate location, no reading is accurate enough to be used.
  static Future<bool> isApproximateOnly() async {
    try {
      return await Geolocator.getLocationAccuracy() ==
          LocationAccuracyStatus.reduced;
    } on PlatformException {
      return false; // There is no location permission at all.
    }
  }

  /// Why no location is recorded although tracking is running, if there is a reason.
  static Future<String?> recordingProblem() async {
    if (!await Geolocator.isLocationServiceEnabled()) return locationOffMessage;
    return await isApproximateOnly() ? approximateOnlyMessage : null;
  }

  /// Makes the tracking notification say whether the location is recorded.
  static Future<void> updateNotification() async {
    try {
      final text = await recordingProblem() ?? _trackingMessage;
      // The plugin can mix up an update and a stop, so only update when needed.
      if (text ==
          await FlutterForegroundTask.getData<String>(key: _notificationKey)) {
        return;
      }
      _throwIfFailed(
        await FlutterForegroundTask.updateService(notificationText: text),
      );
      await FlutterForegroundTask.saveData(key: _notificationKey, value: text);
    } catch (_) {
      // Tried again at the next change, ping or opening of the app.
    }
  }

  /// Whether tracking is running for this shift.
  static Future<bool> isTracking(String attendanceId) async =>
      await FlutterForegroundTask.isRunningService &&
      await FlutterForegroundTask.getData<String>(key: 'attendanceId') ==
          attendanceId;

  /// Android 13 and newer hide the tracking notification until it is allowed.
  /// Tracking works either way, so a refusal is not a failure.
  static Future<void> _askToShowNotification() async {
    try {
      if (await FlutterForegroundTask.checkNotificationPermission() ==
          NotificationPermission.denied) {
        await FlutterForegroundTask.requestNotificationPermission();
      }
    } catch (_) {}
  }

  static Future<void> stop() async {
    // A notification update at the same moment can cancel the stop, so try twice.
    for (var attempt = 1; await FlutterForegroundTask.isRunningService; attempt++) {
      final result = await FlutterForegroundTask.stopService();
      if (attempt > 1) _throwIfFailed(result);
    }
  }

  /// The plugin returns failures instead of throwing them.
  static void _throwIfFailed(ServiceRequestResult result) {
    if (result is ServiceRequestFailure) throw result.error;
  }
}
