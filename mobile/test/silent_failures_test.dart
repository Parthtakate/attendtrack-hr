import 'package:attendtrack/core/services/foreground_location_service.dart';
import 'package:attendtrack/features/field_visits/field_visit_dashboard_screen.dart';
import 'package:attendtrack/features/field_visits/field_visit_models.dart';
import 'package:attendtrack/features/field_visits/field_visit_repository.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';

class _FakeGps extends GeolocatorPlatform {
  LocationPermission permission = LocationPermission.whileInUse;

  @override
  Future<LocationPermission> checkPermission() async => permission;
}

final _request = RequestOptions(path: '/');
final _offline = DioException(
  requestOptions: _request,
  type: DioExceptionType.connectionError,
);

DioException _refused(String message) => DioException(
      requestOptions: _request,
      type: DioExceptionType.badResponse,
      response: Response<dynamic>(
        requestOptions: _request,
        statusCode: 409,
        data: {
          'success': false,
          'error': {'code': 'CONFLICT', 'message': message},
        },
      ),
    );

class _SyncRepository extends FieldVisitRepository {
  _SyncRepository(this.result) : super(Dio());

  final ({int synced, int failed, Object? error}) result;

  @override
  Future<List<OfflineVisitAction>> getOfflineActions() async => [
        OfflineVisitAction(
          id: 'a-1',
          visitId: 'fv-1',
          status: 'COMPLETED',
          capturedAt: '2026-12-30T10:00:00.000Z',
          idempotencyKey: 'k-1',
        ),
      ];

  @override
  Future<FieldVisitPage> listVisits({
    FieldVisitStatus? status,
    int page = 1,
  }) async =>
      (items: <FieldVisit>[], totalPages: 1);

  @override
  Future<({int synced, int failed, Object? error})> syncPendingActions() async =>
      result;
}

void main() {
  final syncCases = <String, ({int synced, int failed, Object? error})>{
    'Synced 2 pending offline visit action(s).': (synced: 2, failed: 0, error: null),
    '2 offline visit action(s) could not be synced. '
        'No internet connection. Please check your network.': (
      synced: 0,
      failed: 2,
      error: _offline
    ),
    'Synced 1. 1 offline visit action(s) could not be synced. '
        'Field visit not found.': (
      synced: 1,
      failed: 1,
      error: _refused('Field visit not found')
    ),
  };
  syncCases.forEach((message, result) {
    testWidgets('visit sync reports: $message', (tester) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            fieldVisitRepositoryProvider.overrideWithValue(_SyncRepository(result)),
          ],
          child: const MaterialApp(
            home: FieldVisitDashboardScreen(
              currentUserId: 'emp-1',
              currentUserRole: 'EMPLOYEE',
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.text('Sync Now'));
      await tester.pumpAndSettle();
      expect(find.text(message), findsOneWidget);
    });
  });

  group('location tracking', () {
    const tracking = MethodChannel('flutter_foreground_task/methods');
    const storage = MethodChannel('plugins.flutter.io/shared_preferences');
    late bool running;
    late _FakeGps gps;
    String? broken;

    setUp(() {
      final messenger =
          TestWidgetsFlutterBinding.ensureInitialized().defaultBinaryMessenger;
      running = false;
      gps = GeolocatorPlatform.instance = _FakeGps();
      broken = null;
      messenger.setMockMethodCallHandler(
        storage,
        (call) async => call.method == 'getAll' ? <String, Object>{} : true,
      );
      messenger.setMockMethodCallHandler(tracking, (call) async {
        if (call.method == broken) throw PlatformException(code: 'failed');
        if (call.method == 'startService') running = true;
        if (call.method == 'stopService') running = false;
        return call.method == 'isRunningService' ? running : null;
      });
      ForegroundLocationService.init();
    });

    Future<void> start() => ForegroundLocationService.start(
          attendanceId: 'at-1',
          baseUrl: 'http://localhost',
          accessToken: 'token',
          deviceId: 'd-1',
          checkInAt: DateTime.now(),
        );

    test('works when the phone allows it', () async {
      await start();
      expect(running, isTrue);
      await start();
      await ForegroundLocationService.stop();
      expect(running, isFalse);
    });

    test('does not start without location permission', () async {
      gps.permission = LocationPermission.denied;
      await expectLater(start(), throwsA(isA<PermissionDeniedException>()));
      expect(running, isFalse);
    });

    test('reports a failed start, restart or stop', () async {
      broken = 'startService';
      await expectLater(start(), throwsA(isA<PlatformException>()));
      running = true;
      broken = 'restartService';
      await expectLater(start(), throwsA(isA<PlatformException>()));
      broken = 'stopService';
      await expectLater(
        ForegroundLocationService.stop(),
        throwsA(isA<PlatformException>()),
      );
    });
  });
}
