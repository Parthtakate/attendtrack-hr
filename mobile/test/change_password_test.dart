import 'package:attendtrack/core/network/dio_client.dart';
import 'package:attendtrack/features/auth/change_password_screen.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

/// The API accepts every current password but 'wrong-password'.
Dio _mockDio(List<Map<String, dynamic>> bodies) {
  final dio = Dio();
  dio.interceptors.add(
    InterceptorsWrapper(
      onRequest: (options, handler) {
        expect(options.path, '/auth/change-password');
        final body = Map<String, dynamic>.from(options.data as Map);
        bodies.add(body);
        if (body['currentPassword'] == 'wrong-password') {
          return handler.reject(
            DioException.badResponse(
              statusCode: 400,
              requestOptions: options,
              response: Response<dynamic>(
                requestOptions: options,
                statusCode: 400,
                data: {
                  'success': false,
                  'error': {
                    'code': 'CURRENT_PASSWORD_WRONG',
                    'message': 'Current password is wrong',
                  },
                },
              ),
            ),
          );
        }
        handler.resolve(
          Response<Map<String, dynamic>>(
            requestOptions: options,
            statusCode: 200,
            data: {
              'success': true,
              'data': {'changed': true},
            },
          ),
        );
      },
    ),
  );
  return dio;
}

void main() {
  late List<Map<String, dynamic>> bodies;

  Future<void> open(WidgetTester tester) async {
    bodies = [];
    await tester.pumpWidget(
      ProviderScope(
        overrides: [dioClientProvider.overrideWithValue(_mockDio(bodies))],
        child: MaterialApp(
          home: Builder(
            builder: (context) => Scaffold(
              body: TextButton(
                onPressed: () => Navigator.push(
                  context,
                  MaterialPageRoute(builder: (_) => const ChangePasswordScreen()),
                ),
                child: const Text('Open'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
  }

  Future<void> submit(
    WidgetTester tester, {
    required String current,
    required String next,
    required String confirm,
  }) async {
    final fields = find.byType(TextFormField);
    await tester.enterText(fields.at(0), current);
    await tester.enterText(fields.at(1), next);
    await tester.enterText(fields.at(2), confirm);
    await tester.tap(find.widgetWithText(FilledButton, 'Change Password'));
    await tester.pumpAndSettle();
  }

  testWidgets('a short new password is not sent', (tester) async {
    await open(tester);
    await submit(tester, current: 'old-password-1', next: 'short', confirm: 'short');
    expect(find.text('The password must be at least 10 characters.'), findsOneWidget);
    expect(bodies, isEmpty);
  });

  testWidgets('the two new passwords must match', (tester) async {
    await open(tester);
    await submit(
      tester,
      current: 'old-password-1',
      next: 'new-password-1',
      confirm: 'new-password-2',
    );
    expect(find.text('The passwords do not match.'), findsOneWidget);
    expect(bodies, isEmpty);
  });

  testWidgets('the current password is required', (tester) async {
    await open(tester);
    await submit(tester, current: '', next: 'new-password-1', confirm: 'new-password-1');
    expect(find.text('Enter your current password.'), findsOneWidget);
    expect(bodies, isEmpty);
  });

  testWidgets('a wrong current password is told', (tester) async {
    await open(tester);
    await submit(
      tester,
      current: 'wrong-password',
      next: 'new-password-1',
      confirm: 'new-password-1',
    );
    expect(find.text('The current password is wrong.'), findsOneWidget);
    expect(find.byType(ChangePasswordScreen), findsOneWidget);
  });

  testWidgets('a good change is sent and closes the screen', (tester) async {
    await open(tester);
    await submit(
      tester,
      current: 'old-password-1',
      next: 'new-password-1',
      confirm: 'new-password-1',
    );
    expect(bodies, [
      {'currentPassword': 'old-password-1', 'newPassword': 'new-password-1'},
    ]);
    expect(find.text('Password changed. Other devices were signed out.'), findsOneWidget);
    expect(find.byType(ChangePasswordScreen), findsNothing);
  });

  testWidgets('the eye button shows the password', (tester) async {
    await open(tester);
    TextField field() => tester.widget<TextField>(find.byType(TextField).first);
    expect(field().obscureText, isTrue);
    await tester.tap(find.byTooltip('Show password').first);
    await tester.pump();
    expect(field().obscureText, isFalse);
  });
}
