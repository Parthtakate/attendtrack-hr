import 'dart:async';
import 'dart:io';

import 'package:attendtrack/core/network/dio_client.dart';
import 'package:attendtrack/core/services/foreground_location_service.dart';
import 'package:attendtrack/features/attendance/attendance_repository.dart';
import 'package:attendtrack/features/auth/auth_repository.dart';
import 'package:attendtrack/features/dashboard/role_home_screen.dart';
import 'package:attendtrack/features/location/location_tracking_status_screen.dart';
// ignore: depend_on_referenced_packages
import 'package:camera_platform_interface/camera_platform_interface.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';

class _NoCamera extends CameraPlatform {
  @override
  Future<List<CameraDescription>> availableCameras() async => const [];
}

class _FakeGps extends GeolocatorPlatform {
  LocationPermission permission = LocationPermission.whileInUse;

  /// Thrown by [getCurrentPosition] while set, like a phone without a GPS fix.
  Object? readError;
  LocationPermission answer = LocationPermission.denied;
  LocationAccuracyStatus accuracy = LocationAccuracyStatus.precise;
  bool locationOn = true;
  final locationChanges = StreamController<ServiceStatus>.broadcast();
  int asked = 0;
  int reads = 0;

  @override
  Future<bool> isLocationServiceEnabled() async => locationOn;

  @override
  Stream<ServiceStatus> getServiceStatusStream() => locationChanges.stream;

  @override
  Future<LocationPermission> checkPermission() async => permission;

  @override
  Future<LocationAccuracyStatus> getLocationAccuracy() async {
    if (permission == LocationPermission.denied) {
      throw PlatformException(code: 'PERMISSION_DENIED');
    }
    return accuracy;
  }

  @override
  Future<Position> getCurrentPosition({LocationSettings? locationSettings}) async {
    reads++;
    final error = readError;
    if (error != null) throw error;
    return Position(
      latitude: 12.97,
      longitude: 77.59,
      timestamp: DateTime.now(),
      accuracy: 5,
      altitude: 0,
      altitudeAccuracy: 0,
      heading: 0,
      headingAccuracy: 0,
      speed: 0,
      speedAccuracy: 0,
    );
  }

  @override
  Future<LocationPermission> requestPermission() async {
    asked++;
    return permission = answer;
  }
}

class _FakeAttendance extends AttendanceRepository {
  _FakeAttendance() : super(Dio());

  String state = 'CHECKED_IN';
  String id = 'at-1';
  Duration openFor = Duration.zero;
  Completer<Map<String, dynamic>>? slowReply;

  @override
  Future<Map<String, dynamic>> getTodayState() async =>
      slowReply?.future ?? reply;

  Map<String, dynamic> get reply => {
        'state': state,
        'attendanceId': id,
        // Far from the phone's time: its clock can be wrong.
        'checkInAt': '2020-01-01T03:30:00.000Z',
        'openForMin': openFor.inMinutes,
      };
}

void main() {
  const tracking = MethodChannel('flutter_foreground_task/methods');
  const storage = MethodChannel('plugins.flutter.io/shared_preferences');
  const failed = 'Checked in, but location tracking could not start.';
  const granted = 0;
  const denied = 1;

  late _FakeGps gps;
  late _FakeAttendance attendance;
  late List<String> calls;
  String? notification;
  var ignoredStops = 0;
  late bool running;
  late int notifications;
  String? broken;
  final saved = <String, Object>{};
  const savedKey = 'flutter.com.pravera.flutter_foreground_task.prefs.';

  setUp(() {
    gps = GeolocatorPlatform.instance = _FakeGps();
    CameraPlatform.instance = _NoCamera();
    attendance = _FakeAttendance();
    calls = [];
    running = false;
    notifications = granted;
    broken = null;
    ignoredStops = 0;

    final messenger =
        TestWidgetsFlutterBinding.ensureInitialized().defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(storage, (call) async {
      if (call.method == 'getAll') return saved;
      final args = call.arguments as Map<dynamic, dynamic>;
      if (call.method == 'setString') {
        saved[args['key'] as String] = args['value'] as Object;
      }
      return true;
    });
    messenger.setMockMethodCallHandler(tracking, (call) async {
      if (call.method == broken) throw PlatformException(code: 'failed');
      if (call.method == 'isRunningService') return running;
      if (call.method == 'checkNotificationPermission') return notifications;
      calls.add(call.method);
      if (call.method == 'requestNotificationPermission') return denied;
      if (call.method.endsWith('startService')) running = true;
      if (call.method == 'stopService' && --ignoredStops < 0) running = false;
      final args = call.arguments;
      if (args is Map && args['notificationContentText'] != null) {
        notification = args['notificationContentText'] as String;
      }
      return null;
    });
    ForegroundLocationService.init();
  });

  Future<void> settle(WidgetTester tester) async {
    // The plugin waits in real time for the service to change state.
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 300)),
    );
    await tester.pumpAndSettle();
  }

  Future<void> openApp(WidgetTester tester) async {
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          attendanceRepositoryProvider.overrideWithValue(attendance),
          accessTokenProvider.overrideWith((_) => 'token'),
        ],
        child: MaterialApp(
          home: RoleHomeScreen(
            user: AuthUser.fromJson(const {
              'id': 'emp-1',
              'employeeCode': 'E1',
              'name': 'Test',
              'phone': '1',
              'role': 'EMPLOYEE',
            }),
            deviceId: 'd-1',
          ),
        ),
      ),
    );
    await settle(tester);
  }

  Future<void> returnToApp(WidgetTester tester) async {
    tester.binding
      ..handleAppLifecycleStateChanged(AppLifecycleState.inactive)
      ..handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await settle(tester);
  }

  testWidgets('opening the app resumes tracking for an open shift',
      (tester) async {
    await openApp(tester);
    expect(calls, ['startService']);
    expect(find.text(failed), findsNothing);

    await returnToApp(tester);
    expect(calls, ['startService'], reason: 'it is already running');
  });

  for (final state in ['NOT_CHECKED_IN', 'CHECKED_OUT', 'ON_LEAVE']) {
    testWidgets('tracking stays off when $state', (tester) async {
      attendance.state = state;
      await openApp(tester);
      expect(calls, isEmpty);
      expect(gps.asked, 0);
    });
  }

  testWidgets('tracking resumes when another screen was opened first',
      (tester) async {
    final reply = attendance.slowReply = Completer();
    await openApp(tester);
    await tester.tap(find.text('Location Tracking Status'));
    await tester.pumpAndSettle();
    expect(calls, isEmpty);
    reply.complete(attendance.reply);
    await settle(tester);
    expect(calls, ['startService']);
  });

  testWidgets('tracking is not resumed while checking out', (tester) async {
    broken = 'startService';
    await openApp(tester);
    broken = null;
    await tester.tap(find.text('Selfie Check-Out'));
    await tester.pumpAndSettle();
    await returnToApp(tester);
    expect(calls, isEmpty);

    // Left without checking out.
    await tester.pageBack();
    await settle(tester);
    expect(calls, ['startService']);
  });

  testWidgets('a late reply from before a check-out is ignored',
      (tester) async {
    final late = attendance.slowReply = Completer();
    await openApp(tester);
    attendance
      ..slowReply = null
      ..state = 'CHECKED_OUT';
    await returnToApp(tester);
    late.complete({...attendance.reply, 'state': 'CHECKED_IN'});
    await settle(tester);
    expect(calls, isEmpty);
    expect(find.text('Checked Out Today'), findsOneWidget);
  });

  testWidgets('tracking is not started while the app is off screen',
      (tester) async {
    final reply = attendance.slowReply = Completer();
    await openApp(tester);
    tester.binding
      ..handleAppLifecycleStateChanged(AppLifecycleState.inactive)
      ..handleAppLifecycleStateChanged(AppLifecycleState.hidden)
      ..handleAppLifecycleStateChanged(AppLifecycleState.paused);
    reply.complete(attendance.reply);
    await settle(tester);
    expect(calls, isEmpty);
    await expectLater(
      ForegroundLocationService.start(
        attendanceId: 'at-1',
        baseUrl: 'http://localhost',
        accessToken: 'token',
        deviceId: 'd-1',
        checkInAt: DateTime.now(),
      ),
      throwsStateError,
    );

    attendance.slowReply = null;
    tester.binding
      ..handleAppLifecycleStateChanged(AppLifecycleState.hidden)
      ..handleAppLifecycleStateChanged(AppLifecycleState.inactive)
      ..handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await settle(tester);
    expect(calls, ['startService']);
    expect(find.text(failed), findsNothing);
  });

  testWidgets("another person's shift on this phone is replaced",
      (tester) async {
    await openApp(tester);
    await tester.pumpWidget(const SizedBox());
    calls.clear();
    attendance.id = 'at-2';
    await openApp(tester);
    expect(calls, ['restartService']);
  });

  testWidgets('a location permission that expired is asked for once',
      (tester) async {
    gps.permission = LocationPermission.denied;
    await openApp(tester);
    expect(gps.asked, 1);
    expect(calls, isEmpty, reason: 'Android would close the app');
    expect(find.text(failed), findsOneWidget);

    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();
    await returnToApp(tester);
    expect(gps.asked, 1);
    expect(find.text(failed), findsNothing);

    // Allowed later, in the phone's settings.
    gps.permission = LocationPermission.whileInUse;
    await returnToApp(tester);
    expect(calls, ['startService']);
  });

  testWidgets('tracking resumes when the permission is given again',
      (tester) async {
    gps
      ..permission = LocationPermission.denied
      ..answer = LocationPermission.whileInUse;
    await openApp(tester);
    expect(calls, ['startService']);
    expect(find.text(failed), findsNothing);
  });

  testWidgets('says so when tracking cannot be resumed', (tester) async {
    broken = 'startService';
    await openApp(tester);
    expect(find.text(failed), findsOneWidget);
  });

  testWidgets('asks to show the notification, and tracks after a refusal',
      (tester) async {
    notifications = denied;
    await openApp(tester);
    expect(calls, ['requestNotificationPermission', 'startService']);
    expect(find.text(failed), findsNothing);
  });

  testWidgets('does not ask again after a final refusal', (tester) async {
    notifications = 2;
    await openApp(tester);
    expect(calls, ['startService']);
  });

  testWidgets('tracks even if the notification question fails', (tester) async {
    notifications = denied;
    broken = 'requestNotificationPermission';
    await openApp(tester);
    expect(calls, ['startService']);
  });

  const nothingWrong = 'AttendTrack is tracking your location';
  final problems = <String, (String, void Function(_FakeGps, bool))>{
    'location is switched off': (
      ForegroundLocationService.locationOffMessage,
      (gps, wrong) => gps.locationOn = !wrong,
    ),
    'only approximate location is allowed': (
      ForegroundLocationService.approximateOnlyMessage,
      (gps, wrong) => gps.accuracy = wrong
          ? LocationAccuracyStatus.reduced
          : LocationAccuracyStatus.precise,
    ),
  };
  problems.forEach((name, problem) {
    final (message, set) = problem;

    testWidgets('says once on the home screen that $name', (tester) async {
      set(gps, true);
      await openApp(tester);
      expect(calls, ['startService', 'updateService']);
      expect(notification, message);
      expect(find.text(message), findsOneWidget);

      await tester.pump(const Duration(seconds: 5));
      await tester.pumpAndSettle();
      await returnToApp(tester);
      expect(find.text(message), findsNothing);
      expect(calls, hasLength(2), reason: 'the notification already says it');

      // Solved in the phone's settings, and later wrong again.
      set(gps, false);
      await returnToApp(tester);
      expect(find.byType(SnackBar), findsNothing);
      expect(notification, nothingWrong);
      set(gps, true);
      await returnToApp(tester);
      expect(find.text(message), findsOneWidget);
      expect(notification, message);
    });

    testWidgets('does not say that $name when not checked in', (tester) async {
      set(gps, true);
      attendance.state = 'CHECKED_OUT';
      await openApp(tester);
      expect(find.byType(SnackBar), findsNothing);
      expect(calls, isEmpty);
    });

    testWidgets('the status screen says that $name', (tester) async {
      running = true;
      set(gps, true);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpWidget(
        const MaterialApp(home: LocationTrackingStatusScreen()),
      );
      await tester.pumpAndSettle();
      expect(find.text('Tracking Inactive'), findsOneWidget);
      expect(find.text(message), findsOneWidget);

      set(gps, false);
      tester.binding
        ..handleAppLifecycleStateChanged(AppLifecycleState.inactive)
        ..handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pump();
      expect(find.byType(CircularProgressIndicator), findsNothing);
      await settle(tester);
      expect(find.text('Tracking Active'), findsOneWidget);
      expect(find.text(message), findsNothing);

      // Checked out: this is not why nothing is recorded.
      running = false;
      set(gps, true);
      await returnToApp(tester);
      expect(find.text('Tracking Inactive'), findsOneWidget);
      expect(find.text(message), findsNothing);
    });
  });

  testWidgets('the notification follows the location switch while tracking runs',
      (tester) async {
    await openApp(tester);
    expect(calls, ['startService']);
    expect(notification, nothingWrong);

    final handler = LocationTaskHandler();
    await tester.runAsync(
      () => handler.onStart(DateTime.now(), TaskStarter.developer),
    );
    for (final on in [false, true]) {
      gps.locationOn = on;
      gps.locationChanges.add(on ? ServiceStatus.enabled : ServiceStatus.disabled);
      await settle(tester);
      expect(
        notification,
        on ? nothingWrong : ForegroundLocationService.locationOffMessage,
      );
    }
    expect(calls, ['startService', 'updateService', 'updateService']);
    await tester.runAsync(() => handler.onDestroy(DateTime.now()));
    expect(gps.locationChanges.hasListener, isFalse);
  });

  testWidgets('the notification is corrected when Android restarts tracking',
      (tester) async {
    await openApp(tester);
    gps.accuracy = LocationAccuracyStatus.reduced;
    final handler = LocationTaskHandler();
    await tester.runAsync(
      () => handler.onStart(DateTime.now(), TaskStarter.system),
    );
    await settle(tester);
    expect(notification, ForegroundLocationService.approximateOnlyMessage);
    await tester.runAsync(() => handler.onDestroy(DateTime.now()));
  });

  group('16 hours after the check-in', () {
    DateTime hoursAgo(double hours) =>
        DateTime.now().subtract(Duration(minutes: (hours * 60).round()));

    /// Runs the tracking that belongs to the saved shift.
    Future<void> track(WidgetTester tester, {bool repeat = true}) async {
      final handler = LocationTaskHandler();
      await tester.runAsync(() async {
        await handler.onStart(DateTime.now(), TaskStarter.developer);
        if (repeat) handler.onRepeatEvent(DateTime.now());
        await Future<void>.delayed(const Duration(milliseconds: 600));
        await handler.onDestroy(DateTime.now());
      });
    }

    testWidgets('tracking stops without reading the location', (tester) async {
      await openApp(tester);
      saved['${savedKey}checkInAt'] =
          hoursAgo(15.9).toUtc().toIso8601String();
      await track(tester);
      expect(running, isTrue);
      expect(gps.reads, 1);

      saved['${savedKey}checkInAt'] =
          hoursAgo(16.1).toUtc().toIso8601String();
      await track(tester, repeat: false);
      expect(running, isFalse);
      expect(gps.reads, 1);
    });

    testWidgets('tracking that is already running stops', (tester) async {
      await openApp(tester);
      saved['${savedKey}checkInAt'] = DateTime.now()
          .subtract(const Duration(hours: 16) - const Duration(seconds: 1))
          .toUtc()
          .toIso8601String();
      final handler = LocationTaskHandler();
      await tester.runAsync(() async {
        await handler.onStart(DateTime.now(), TaskStarter.developer);
        await Future<void>.delayed(const Duration(milliseconds: 1100));
        expect(running, isTrue);
        handler.onRepeatEvent(DateTime.now());
        await Future<void>.delayed(const Duration(milliseconds: 600));
        await handler.onDestroy(DateTime.now());
      });
      expect(running, isFalse);
      expect(gps.reads, 0);
    });

    testWidgets('a resumed shift keeps its age', (tester) async {
      attendance.openFor = const Duration(hours: 10);
      await openApp(tester);
      expect(calls, ['startService']);
      final checkInAt = DateTime.parse(saved['${savedKey}checkInAt']! as String);
      expect(DateTime.now().difference(checkInAt).inMinutes, 600);
    });

    testWidgets('tracking is not resumed', (tester) async {
      attendance.openFor = const Duration(hours: 16, minutes: 1);
      await openApp(tester);
      expect(calls, isEmpty);
      expect(find.byType(SnackBar), findsNothing);
      expect(find.text('Selfie Check-Out'), findsOneWidget);
    });
  });

  for (final (status, newShift, stops) in [
    (409, false, true),
    (409, true, false),
    (500, false, false),
    (201, false, false),
  ]) {
    testWidgets(
        'a location answered with $status stops tracking: $stops '
        '(checked in again meanwhile: $newShift)',
        (tester) async {
      await openApp(tester);
      final overrides = HttpOverrides.current;
      HttpOverrides.global = null;
      addTearDown(() => HttpOverrides.global = overrides);
      late HttpServer server;
      var received = 0;
      await tester.runAsync(() async {
        server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
        server.listen((request) {
          received++;
          request.response
            ..statusCode = status
            ..close();
        });
      });
      saved['${savedKey}baseUrl'] =
          'http://127.0.0.1:${server.port}';
      final handler = LocationTaskHandler();
      await tester.runAsync(() async {
        await handler.onStart(DateTime.now(), TaskStarter.developer);
        if (newShift) saved['${savedKey}attendanceId'] = 'at-2';
        handler.onRepeatEvent(DateTime.now());
        await Future<void>.delayed(const Duration(seconds: 1));
        await handler.onDestroy(DateTime.now());
        await server.close(force: true);
      });
      expect(received, 1);
      expect(running, !stops);
    });
  }

  testWidgets('a failed location reading is retried before the next cycle',
      (tester) async {
    await openApp(tester);
    final overrides = HttpOverrides.current;
    HttpOverrides.global = null;
    addTearDown(() => HttpOverrides.global = overrides);
    LocationTaskHandler.retryAfter = const Duration(milliseconds: 40);
    addTearDown(
      () => LocationTaskHandler.retryAfter = const Duration(minutes: 2),
    );
    late HttpServer server;
    var received = 0;
    await tester.runAsync(() async {
      server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      server.listen((request) {
        received++;
        request.response
          // The server fails once, then accepts the location.
          ..statusCode = received == 1 ? 500 : 201
          ..close();
      });
    });
    saved['${savedKey}baseUrl'] = 'http://127.0.0.1:${server.port}';
    // No GPS fix at first, like a phone indoors.
    gps.readError = TimeoutException('no fix');
    final handler = LocationTaskHandler();
    await tester.runAsync(() async {
      Future<void> waitFor(bool Function() done, String what) async {
        final end = DateTime.now().add(const Duration(seconds: 5));
        while (!done()) {
          if (DateTime.now().isAfter(end)) fail('timed out: $what');
          await Future<void>.delayed(const Duration(milliseconds: 20));
        }
      }

      await handler.onStart(DateTime.now(), TaskStarter.developer);
      handler.onRepeatEvent(DateTime.now());
      await waitFor(() => gps.reads >= 2, 'a retry after the failed reading');
      gps.readError = null;
      await waitFor(() => received >= 2, 'a retry after the failed request');
      // A successful ping ends the retries.
      await Future<void>.delayed(const Duration(milliseconds: 300));
      await handler.onDestroy(DateTime.now());
      await server.close(force: true);
    });
    expect(received, 2);
    expect(running, isTrue);
  });

  testWidgets('a stop that was cancelled by an update is repeated',
      (tester) async {
    await openApp(tester);
    calls.clear();
    ignoredStops = 1;
    await tester.runAsync(ForegroundLocationService.stop);
    expect(calls, ['stopService', 'stopService']);
    expect(running, isFalse);
  });

  testWidgets('a notification that cannot be changed is not a tracking failure',
      (tester) async {
    broken = 'updateService';
    gps.locationOn = false;
    await openApp(tester);
    expect(find.text(failed), findsNothing);
    expect(notification, nothingWrong);

    broken = null;
    await returnToApp(tester);
    expect(notification, ForegroundLocationService.locationOffMessage);
  });

  testWidgets('the status screen opens without location permission',
      (tester) async {
    gps.permission = LocationPermission.denied;
    await tester.pumpWidget(
      const MaterialApp(home: LocationTrackingStatusScreen()),
    );
    await tester.pumpAndSettle();
    expect(find.text('Tracking Inactive'), findsOneWidget);
    expect(find.text('denied'), findsOneWidget);
  });

  testWidgets('the status screen shows the real interval and limit', (tester) async {
    running = true;
    await tester.pumpWidget(
      const MaterialApp(home: LocationTrackingStatusScreen()),
    );
    await tester.pumpAndSettle();
    expect(find.text('Tracking Active'), findsOneWidget);
    expect(
      find.text(
        'Location pings are recorded every 30 minutes only while checked in, '
        'for up to 16 hours.',
      ),
      findsOneWidget,
    );
  });
}
