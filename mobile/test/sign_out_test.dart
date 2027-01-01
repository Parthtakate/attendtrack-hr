import 'package:attendtrack/core/network/dio_client.dart';
import 'package:attendtrack/features/auth/auth_repository.dart';
import 'package:attendtrack/features/auth/login_screen.dart';
import 'package:attendtrack/features/auth/user_profile_screen.dart';
import 'package:attendtrack/features/dashboard/role_home_screen.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';

/// The phone is offline, or the session is over: sign-out is refused.
Dio _mockDio(List<RequestOptions> sent, {required bool offline}) {
  final dio = Dio();
  dio.interceptors.add(
    InterceptorsWrapper(
      onRequest: (options, handler) {
        sent.add(options);
        if (options.path == '/auth/logout') {
          if (offline) {
            return handler.reject(DioException(
              requestOptions: options,
              type: DioExceptionType.connectionError,
            ));
          }
          return handler.reject(DioException.badResponse(
            statusCode: 401,
            requestOptions: options,
            response: Response<dynamic>(requestOptions: options, statusCode: 401),
          ));
        }
        handler.resolve(
          Response<Map<String, dynamic>>(
            requestOptions: options,
            statusCode: 200,
            data: {
              'success': true,
              'data': {'state': 'NOT_CHECKED_IN'},
            },
          ),
        );
      },
    ),
  );
  return dio;
}

final _user = AuthUser(id: 'u-1', name: 'Ravi', phone: '+91', role: 'EMPLOYEE');

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const tracking = MethodChannel('flutter_foreground_task/methods');

  late List<RequestOptions> sent;
  late ProviderContainer container;
  String? tokenWhenTrackingStopped;

  Future<void> open(WidgetTester tester, Widget screen, {bool offline = true}) async {
    FlutterSecureStorage.setMockInitialValues({'refreshToken': 'r-1'});
    sent = [];
    tokenWhenTrackingStopped = null;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(tracking, (call) async {
      if (call.method == 'isRunningService') {
        tokenWhenTrackingStopped = container.read(accessTokenProvider);
      }
      return false;
    });
    addTearDown(() =>
        tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(tracking, null));
    container = ProviderContainer(
      overrides: [
        dioClientProvider.overrideWithValue(_mockDio(sent, offline: offline)),
      ],
    );
    addTearDown(container.dispose);
    container.read(accessTokenProvider.notifier).state = 'access-1';
    container.read(currentUserProvider.notifier).state = _user;
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MaterialApp(home: screen),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> expectSignedOut(WidgetTester tester) async {
    expect(sent.any((r) => r.path == '/auth/logout'), isTrue);
    expect(container.read(accessTokenProvider), isNull);
    expect(container.read(currentUserProvider), isNull);
    expect(await const FlutterSecureStorage().read(key: 'refreshToken'), isNull);
    expect(find.byType(LoginScreen), findsOneWidget);
    expect(find.text('Sign In'), findsOneWidget);
    // Tracking stops while the token is still there, so the stop can be told.
    expect(tokenWhenTrackingStopped, 'access-1');
  }

  testWidgets('the profile signs out while offline', (tester) async {
    await open(tester, UserProfileScreen(user: _user, deviceId: 'd-1'));
    // The button is below the fold of the lazily built list.
    await tester.scrollUntilVisible(find.text('Sign Out'), 200);
    await tester.tap(find.text('Sign Out'));
    await tester.pumpAndSettle();
    await expectSignedOut(tester);
  });

  testWidgets('the home screen signs out when the session is over', (tester) async {
    await open(
      tester,
      RoleHomeScreen(user: _user, deviceId: 'd-1'),
      offline: false,
    );
    await tester.tap(find.byIcon(Icons.logout));
    await tester.pumpAndSettle();
    await expectSignedOut(tester);
  });

  testWidgets('the profile offers a password change and the notice', (tester) async {
    await open(tester, UserProfileScreen(user: _user, deviceId: 'd-1'));
    expect(find.text('Change password'), findsOneWidget);
    expect(find.text('Privacy notice'), findsOneWidget);
  });
}
