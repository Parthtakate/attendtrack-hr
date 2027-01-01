import 'package:attendtrack/core/network/api_error_mapper.dart';
import 'package:attendtrack/core/network/dio_client.dart';
import 'package:attendtrack/core/privacy_notice.dart';
import 'package:attendtrack/core/update/force_update_screen.dart';
import 'package:attendtrack/shared/ist_time.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

DioException _refusedWith(String code) {
  final request = RequestOptions(path: '/');
  return DioException.badResponse(
    statusCode: 400,
    requestOptions: request,
    response: Response<dynamic>(
      requestOptions: request,
      statusCode: 400,
      data: {
        'success': false,
        'error': {'code': code, 'message': 'Refused'},
      },
    ),
  );
}

void main() {
  group('release server address guard', () {
    test('refuses the emulator default and plain http', () {
      expect(isUsableReleaseServerAddress(defaultApiBaseUrl), isFalse);
      expect(isUsableReleaseServerAddress('http://api.example.com/api/v1'), isFalse);
      expect(isUsableReleaseServerAddress(''), isFalse);
    });

    test('accepts an https address', () {
      expect(isUsableReleaseServerAddress('https://api.example.com/api/v1'), isTrue);
    });
  });

  group('forced update', () {
    testWidgets('without an address there is no button, only advice', (tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: ForceUpdateScreen(
            minVersion: '1.2.0',
            message: 'Please update',
            updateUrl: '',
          ),
        ),
      );
      expect(find.text('Update Now'), findsNothing);
      expect(find.text(ForceUpdateScreen.askAdminMessage), findsOneWidget);
    });

    testWidgets('with an address the button is shown', (tester) async {
      await tester.pumpWidget(
        const MaterialApp(
          home: ForceUpdateScreen(
            minVersion: '1.2.0',
            message: 'Please update',
            updateUrl: 'https://example.com/app.apk',
          ),
        ),
      );
      expect(find.text('Update Now'), findsOneWidget);
      expect(find.text(ForceUpdateScreen.askAdminMessage), findsNothing);
    });
  });

  group('privacy notice text', () {
    test('names the company and the contact', () {
      final text = privacyNoticeText(companyName: 'Acme Ltd');
      expect(text, startsWith('Privacy notice for AttendTrack HR (version $privacyNoticeVersion)'));
      expect(text, contains('Acme Ltd uses the AttendTrack HR app'));
      expect(text, contains('contact HR.'));
      expect(text, isNot(contains('[')));
      expect(text, endsWith('By tapping Accept you confirm that you have read this notice.'));
    });

    test('falls back when the company has no name', () {
      expect(privacyNoticeText(), contains('Your employer uses the AttendTrack HR app'));
      expect(privacyNoticeText(companyName: '  '), contains('Your employer uses'));
    });
  });

  test('today in India is the date after 18:30 UTC', () {
    expect(istDateString(DateTime.utc(2027, 1, 1, 18, 29)), '2027-01-01');
    expect(istDateString(DateTime.utc(2027, 1, 1, 18, 30)), '2027-01-02');
  });

  test('new error codes have friendly messages', () {
    expect(
      ApiErrorMapper.toFriendlyMessage(_refusedWith('CURRENT_PASSWORD_WRONG')),
      'The current password is wrong.',
    );
    expect(
      ApiErrorMapper.toFriendlyMessage(_refusedWith('SELF_DEACTIVATE')),
      'You cannot deactivate your own account.',
    );
  });
}
