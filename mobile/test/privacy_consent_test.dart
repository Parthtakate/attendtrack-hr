import 'package:attendtrack/core/network/dio_client.dart';
import 'package:attendtrack/core/privacy_notice.dart';
import 'package:attendtrack/features/auth/auth_repository.dart';
import 'package:attendtrack/features/auth/privacy_notice_screen.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';

/// Answers every request the notice, the home screen and sign-out make.
Dio _mockDio(List<RequestOptions> sent, {bool companyFails = false}) {
  final dio = Dio();
  dio.interceptors.add(
    InterceptorsWrapper(
      onRequest: (options, handler) {
        sent.add(options);
        Map<String, dynamic> data = {};
        if (options.path == '/config/company-profile') {
          if (companyFails) {
            return handler.reject(DioException(
              requestOptions: options,
              type: DioExceptionType.connectionError,
            ));
          }
          data = {'companyName': 'Acme Ltd'};
        } else if (options.path == '/auth/consent') {
          data = {
            'consentVersion': privacyNoticeVersion,
            'consentAcceptedAt': '2027-01-02T04:00:00.000Z',
          };
        } else if (options.path == '/attendance/today') {
          data = {'state': 'NOT_CHECKED_IN'};
        }
        handler.resolve(
          Response<Map<String, dynamic>>(
            requestOptions: options,
            statusCode: 200,
            data: {'success': true, 'data': data},
          ),
        );
      },
    ),
  );
  return dio;
}

final _user = AuthUser(
  id: 'u-1',
  name: 'Ravi',
  phone: '+911234567890',
  role: 'EMPLOYEE',
);

void main() {
  late List<RequestOptions> sent;
  late ProviderContainer container;

  Future<void> open(WidgetTester tester, {bool companyFails = false}) async {
    FlutterSecureStorage.setMockInitialValues({'refreshToken': 'r-1'});
    // Sign-out stops location tracking; no tracking is running here.
    const tracking = MethodChannel('flutter_foreground_task/methods');
    tester.binding.defaultBinaryMessenger
        .setMockMethodCallHandler(tracking, (_) async => false);
    addTearDown(() => tester.binding.defaultBinaryMessenger
        .setMockMethodCallHandler(tracking, null));
    sent = [];
    container = ProviderContainer(
      overrides: [
        dioClientProvider.overrideWithValue(_mockDio(sent, companyFails: companyFails)),
      ],
    );
    addTearDown(container.dispose);
    container.read(accessTokenProvider.notifier).state = 'access-1';
    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MaterialApp(
          home: PrivacyNoticeScreen(user: _user, deviceId: 'd-1'),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  testWidgets('shows the notice with the company name and no way back',
      (tester) async {
    await open(tester);
    expect(find.textContaining('Acme Ltd uses the AttendTrack HR app'), findsOneWidget);
    expect(find.byType(BackButton), findsNothing);
    expect(find.text('Accept'), findsOneWidget);
    expect(find.text('Decline'), findsOneWidget);
  });

  testWidgets('names the employer generally when the profile cannot be read',
      (tester) async {
    await open(tester, companyFails: true);
    expect(find.textContaining('Your employer uses the AttendTrack HR app'), findsOneWidget);
  });

  testWidgets('accept records the consent and opens the home screen',
      (tester) async {
    await open(tester);
    await tester.tap(find.text('Accept'));
    await tester.pumpAndSettle();

    final consent = sent.where((r) => r.path == '/auth/consent').toList();
    expect(consent, hasLength(1));
    expect(consent.single.method, 'POST');
    expect(consent.single.data, {'version': privacyNoticeVersion});
    expect(container.read(currentUserProvider)?.consentVersion, privacyNoticeVersion);
    expect(find.text('AttendTrack (EMPLOYEE)'), findsOneWidget);
    expect(find.byType(PrivacyNoticeScreen), findsNothing);
  });

  testWidgets('decline signs out and returns to the login screen',
      (tester) async {
    await open(tester);
    await tester.tap(find.text('Decline'));
    await tester.pumpAndSettle();

    expect(sent.any((r) => r.path == '/auth/logout'), isTrue);
    expect(sent.any((r) => r.path == '/auth/consent'), isFalse);
    expect(container.read(accessTokenProvider), isNull);
    expect(
      await const FlutterSecureStorage().read(key: 'refreshToken'),
      isNull,
    );
    expect(find.text('Sign In'), findsOneWidget);
    expect(find.text(PrivacyNoticeScreen.declinedMessage), findsOneWidget);
  });

  testWidgets('from the profile it is read-only', (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [dioClientProvider.overrideWithValue(_mockDio([]))],
        child: const MaterialApp(home: PrivacyNoticeScreen()),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('Acme Ltd uses'), findsOneWidget);
    expect(find.text('Accept'), findsNothing);
    expect(find.text('Decline'), findsNothing);
  });
}
