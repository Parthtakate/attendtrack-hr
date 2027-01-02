import 'dart:convert';

import 'package:attendtrack/core/network/dio_client.dart';
import 'package:attendtrack/core/privacy_notice.dart';
import 'package:attendtrack/features/auth/auth_repository.dart';
import 'package:attendtrack/features/auth/login_screen.dart';
import 'package:attendtrack/features/dashboard/role_home_screen.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:package_info_plus/package_info_plus.dart';

String _token(String role) =>
    'h.${base64Url.encode(utf8.encode(jsonEncode({'role': role}))).replaceAll('=', '')}.s';

/// Like the real server: every request needs a token, and a refresh token works once.
class _Server implements HttpClientAdapter {
  bool offline = false;
  bool sessionOver = false;
  String role = 'EMPLOYEE';
  final paths = <String>[];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    paths.add(options.path);
    if (offline) {
      throw DioException(
        requestOptions: options,
        type: DioExceptionType.connectionError,
      );
    }
    if (options.path == '/auth/refresh') {
      final sent = options.data as Map;
      if (sessionOver || sent['refreshToken'] != 'r-1' || sent['deviceId'] != 'phone-1') {
        return _json(401, {});
      }
      return _json(201, {
        'data': {'accessToken': _token(role), 'refreshToken': 'r-2'},
      });
    }
    if (options.headers['Authorization'] != 'Bearer ${_token(role)}') {
      return _json(401, {});
    }
    return _json(200, {
      'data': options.path == '/config/app-version'
          ? {'updateRequired': false}
          : {'state': 'NOT_CHECKED_IN'},
    });
  }

  ResponseBody _json(int status, Object body) => ResponseBody.fromString(
        jsonEncode(body),
        status,
        headers: {
          Headers.contentTypeHeader: [Headers.jsonContentType],
        },
      );

  @override
  void close({bool force = false}) {}
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const tracking = MethodChannel('flutter_foreground_task/methods');
  const storage = FlutterSecureStorage();

  final saved = jsonEncode(AuthUser(
    id: 'u-1',
    name: 'Ravi',
    phone: '+919000000001',
    role: 'EMPLOYEE',
    consentVersion: privacyNoticeVersion,
  ).toJson());

  late _Server server;
  late ProviderContainer container;

  Future<void> startApp(WidgetTester tester, {bool signedIn = true}) async {
    FlutterSecureStorage.setMockInitialValues({
      'attendtrack_device_uuid': 'phone-1',
      if (signedIn) 'refreshToken': 'r-1',
      if (signedIn) 'signedInUser': saved,
    });
    PackageInfo.setMockInitialValues(
      appName: 'AttendTrack HR',
      packageName: 'com.attendtrack.hr',
      version: '1.0.0',
      buildNumber: '1',
      buildSignature: '',
    );
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(tracking, (_) async => false);
    addTearDown(() => messenger.setMockMethodCallHandler(tracking, null));
    container = ProviderContainer();
    addTearDown(container.dispose);
    container.read(dioClientProvider).httpClientAdapter = server;
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: const MaterialApp(home: LoginScreen(restoreSession: true)),
      ),
    );
    await tester.pumpAndSettle();
  }

  setUp(() => server = _Server());

  testWidgets('opens the home screen without a password', (tester) async {
    await startApp(tester);

    expect(find.byType(RoleHomeScreen), findsOneWidget);
    expect(await storage.read(key: 'refreshToken'), 'r-2');
    // The one-time token is only used once the server has answered.
    expect(server.paths.first, '/config/app-version');
  });

  testWidgets('shows the form when nobody is signed in', (tester) async {
    await startApp(tester, signedIn: false);

    expect(find.text('Sign In'), findsOneWidget);
    expect(server.paths, isEmpty);
  });

  testWidgets('asks for the password when the session is over', (tester) async {
    server.sessionOver = true;
    await startApp(tester);

    expect(find.text('Sign In'), findsOneWidget);
    expect(find.text('Your session has ended. Please sign in again.'), findsOneWidget);
  });

  testWidgets('stays signed in while offline', (tester) async {
    server.offline = true;
    await startApp(tester);

    expect(find.byType(RoleHomeScreen), findsOneWidget);
    expect(await storage.read(key: 'refreshToken'), 'r-1');
  });

  testWidgets('a role changed by the admin is used at the next start', (tester) async {
    server.role = 'SUPERVISOR';
    await startApp(tester);

    expect(container.read(currentUserProvider)?.role, 'SUPERVISOR');
    expect(find.textContaining('SUPERVISOR'), findsWidgets);
  });

  testWidgets('signing out is remembered', (tester) async {
    await startApp(tester);
    await tester.tap(find.byIcon(Icons.logout));
    await tester.pumpAndSettle();

    expect(find.text('Sign In'), findsOneWidget);
    expect(await storage.read(key: 'refreshToken'), isNull);
    expect(await storage.read(key: 'signedInUser'), isNull);
  });
}
