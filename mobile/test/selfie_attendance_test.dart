import 'package:attendtrack/core/network/dio_client.dart';
import 'package:attendtrack/core/services/foreground_location_service.dart';
import 'package:attendtrack/features/attendance/attendance_repository.dart';
import 'package:attendtrack/features/attendance/selfie_attendance_screen.dart';
// ignore: depend_on_referenced_packages
import 'package:camera_platform_interface/camera_platform_interface.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';

class _FakeCamera extends CameraPlatform {
  @override
  Future<List<CameraDescription>> availableCameras() async => const [
        CameraDescription(
          name: 'front',
          lensDirection: CameraLensDirection.front,
          sensorOrientation: 0,
        ),
      ];

  @override
  Future<int> createCameraWithSettings(
    CameraDescription cameraDescription,
    MediaSettings mediaSettings,
  ) async =>
      1;

  @override
  Future<void> initializeCamera(
    int cameraId, {
    ImageFormatGroup imageFormatGroup = ImageFormatGroup.unknown,
  }) async {}

  @override
  Stream<CameraInitializedEvent> onCameraInitialized(int cameraId) => Stream.value(
        const CameraInitializedEvent(
          1,
          100,
          100,
          ExposureMode.auto,
          false,
          FocusMode.auto,
          false,
        ),
      );

  @override
  Stream<CameraErrorEvent> onCameraError(int cameraId) =>
      Stream.fromFuture(Future.any(const []));

  @override
  Stream<DeviceOrientationChangedEvent> onDeviceOrientationChanged() =>
      const Stream.empty();

  @override
  Widget buildPreview(int cameraId) => const SizedBox();

  @override
  Future<XFile> takePicture(int cameraId) async => XFile.fromData(Uint8List(1));

  @override
  Future<void> dispose(int cameraId) async {}
}

class _FakeGps extends GeolocatorPlatform {
  LocationAccuracyStatus accuracy = LocationAccuracyStatus.precise;

  @override
  Future<LocationAccuracyStatus> getLocationAccuracy() async => accuracy;

  @override
  Future<bool> isLocationServiceEnabled() async => true;

  @override
  Future<LocationPermission> checkPermission() async => LocationPermission.always;

  @override
  Future<Position> getCurrentPosition({LocationSettings? locationSettings}) async =>
      Position(
        longitude: 77.59,
        latitude: 12.97,
        timestamp: DateTime(2026),
        accuracy: 5,
        altitude: 0,
        altitudeAccuracy: 0,
        heading: 0,
        headingAccuracy: 0,
        speed: 0,
        speedAccuracy: 0,
      );
}

class _FakeAttendance extends AttendanceRepository {
  _FakeAttendance(this.checkInReply) : super(Dio());

  final Map<String, dynamic> checkInReply;

  @override
  Future<Map<String, dynamic>> checkIn({
    required Uint8List selfieBytes,
    required double lat,
    required double lng,
    required double accuracy,
    required String deviceId,
  }) async =>
      checkInReply;

  @override
  Future<Map<String, dynamic>> checkOut({
    required String attendanceId,
    required Uint8List selfieBytes,
    required double lat,
    required double lng,
    required double accuracy,
  }) async =>
      {};
}

void main() {
  const tracking = MethodChannel('flutter_foreground_task/methods');
  const storage = MethodChannel('plugins.flutter.io/shared_preferences');
  const saved = {
    'data': {'id': 'at-1'},
  };

  var askedToNotify = 0;

  Future<int> submit(
    WidgetTester tester, {
    bool checkOut = false,
    bool trackingWorks = true,
    Map<String, dynamic> reply = saved,
    LocationAccuracyStatus accuracy = LocationAccuracyStatus.precise,
  }) async {
    var running = checkOut;
    var refreshed = 0;
    askedToNotify = 0;
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(
      storage,
      (call) async => call.method == 'getAll' ? <String, Object>{} : true,
    );
    messenger.setMockMethodCallHandler(tracking, (call) async {
      if (call.method == 'isRunningService') return running;
      if (call.method == 'checkNotificationPermission') return 1;
      if (call.method == 'requestNotificationPermission') {
        askedToNotify++;
        return 1;
      }
      if (!trackingWorks) throw PlatformException(code: 'failed');
      running = call.method == 'startService';
      return null;
    });
    CameraPlatform.instance = _FakeCamera();
    GeolocatorPlatform.instance = _FakeGps()..accuracy = accuracy;
    ForegroundLocationService.init();

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          attendanceRepositoryProvider.overrideWithValue(_FakeAttendance(reply)),
          accessTokenProvider.overrideWith((_) => 'token'),
        ],
        child: MaterialApp(
          home: SelfieAttendanceScreen(
            isCheckOut: checkOut,
            deviceId: 'd-1',
            attendanceId: checkOut ? 'at-1' : null,
            onCheckInSuccess: () => refreshed++,
            onCheckOutSuccess: () => refreshed++,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.runAsync(() async {
      await tester.tap(find.byIcon(Icons.camera_alt));
      await Future<void>.delayed(const Duration(milliseconds: 300));
    });
    await tester.pumpAndSettle();
    return refreshed;
  }

  testWidgets('check-in succeeds when tracking starts', (tester) async {
    expect(await submit(tester), 1);
    expect(find.text('Checked in successfully.'), findsOneWidget);
    expect(find.text('Checked In'), findsOneWidget);
    expect(askedToNotify, 1);
  });

  testWidgets('check-in is kept but says tracking did not start', (tester) async {
    expect(await submit(tester, trackingWorks: false), 1);
    expect(
      find.text('Checked in, but location tracking could not start.'),
      findsOneWidget,
    );
    expect(find.text('Checked in successfully.'), findsNothing);
    expect(find.text('Checked In'), findsOneWidget);
  });

  testWidgets('an unexpected check-in reply still counts as checked in',
      (tester) async {
    expect(await submit(tester, reply: {'data': 'unexpected'}), 1);
    expect(
      find.text('Checked in, but location tracking could not start.'),
      findsOneWidget,
    );
    expect(find.text('Checked In'), findsOneWidget);
  });

  for (final checkOut in [false, true]) {
    testWidgets(
        'approximate location is refused at check-${checkOut ? 'out' : 'in'}',
        (tester) async {
      final refreshed = await submit(
        tester,
        checkOut: checkOut,
        accuracy: LocationAccuracyStatus.reduced,
      );
      expect(refreshed, 0);
      expect(
        find.text('Precise location is off. Enable it in app settings.'),
        findsOneWidget,
      );
      expect(find.byIcon(Icons.camera_alt), findsOneWidget);
    });
  }

  testWidgets('check-out reports whether tracking stopped', (tester) async {
    expect(await submit(tester, checkOut: true), 1);
    expect(find.text('Checked out successfully.'), findsOneWidget);
  });

  testWidgets('check-out is kept but says tracking did not stop', (tester) async {
    expect(await submit(tester, checkOut: true, trackingWorks: false), 1);
    expect(
      find.text('Checked out, but location tracking could not be stopped.'),
      findsOneWidget,
    );
    expect(find.text('Checked Out'), findsOneWidget);
  });
}
