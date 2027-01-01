import 'dart:convert';
import 'dart:typed_data';

import 'package:attendtrack/features/attendance/attendance_repository.dart';
import 'package:attendtrack/features/auth/auth_repository.dart';
import 'package:attendtrack/features/dashboard/role_home_screen.dart';
import 'package:attendtrack/features/hr/hr_missed_check_outs_screen.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

class _FakeAttendance extends AttendanceRepository {
  _FakeAttendance([this.today = const {}]) : super(Dio());

  final Map<String, dynamic> today;
  final corrections = <String>[];
  String? refusal;
  List<String> finalizedMonths = [];
  // 01:30 on 29 December in India.
  String checkInAt = '2026-12-28T20:00:00.000Z';

  @override
  Future<Map<String, dynamic>> getTodayState() async => today;

  @override
  Future<List<Map<String, dynamic>>> getMissedCheckOuts() async => [
        if (corrections.isEmpty)
          {
            'id': 'at-1',
            'employeeId': 'emp-1',
            'employee': {
              'name': 'Ravi Kumar',
              'employeeCode': 'EMP-001',
              'department': 'Field',
            },
            'checkInAt': checkInAt,
          },
      ];

  @override
  Future<Map<String, dynamic>> correctCheckOut({
    required String attendanceId,
    required DateTime checkOutAt,
    required String reason,
  }) async {
    if (refusal != null) {
      final request = RequestOptions();
      throw DioException.badResponse(
        statusCode: 400,
        requestOptions: request,
        response: Response(
          requestOptions: request,
          statusCode: 400,
          data: {
            'error': {'code': 'BAD_REQUEST', 'message': refusal},
          },
        ),
      );
    }
    corrections.add('$attendanceId ${checkOutAt.toIso8601String()} $reason');
    return {'finalizedPayrollMonths': finalizedMonths};
  }
}

class _FakeApi implements HttpClientAdapter {
  final requests = <String>[];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add('${options.method} ${options.uri} ${jsonEncode(options.data)}');
    return ResponseBody.fromString(
      '{"data": {"items": [{"id": "at-1"}]}}',
      200,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

void main() {
  const hrScreen = HrMissedCheckOutsScreen(currentUserId: 'hr-1');

  test('the server gets the requests it expects', () async {
    final api = _FakeApi();
    final attendance = AttendanceRepository(
      Dio(BaseOptions(baseUrl: 'http://api'))..httpClientAdapter = api,
    );
    expect(await attendance.getMissedCheckOuts(), [
      {'id': 'at-1'},
    ]);
    await attendance.correctCheckOut(
      attendanceId: 'at-1',
      checkOutAt: DateTime.utc(2026, 12, 29, 12, 30),
      reason: 'Forgot',
    );
    expect(api.requests, [
      'GET http://api/attendance?missedCheckOut=true&limit=100 null',
      'PATCH http://api/attendance/at-1/manual-update '
          '{"checkOutAt":"2026-12-29T12:30:00.000Z","reason":"Forgot"}',
    ]);
  });

  Future<void> open(
    WidgetTester tester,
    _FakeAttendance attendance,
    Widget screen,
  ) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [attendanceRepositoryProvider.overrideWithValue(attendance)],
        child: MaterialApp(home: screen),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> tap(WidgetTester tester, String text) async {
    await tester.tap(find.text(text));
    await tester.pumpAndSettle();
  }

  group('HR', () {
    Future<void> fillIn(WidgetTester tester) async {
      await tap(tester, 'Ravi Kumar (EMP-001)');
      await tap(tester, 'Time: Not set');
      await tap(tester, 'OK'); // 18:00
      await tester.enterText(find.byType(TextField), ' Forgot ');
    }

    testWidgets('adds a forgotten check-out in India time', (tester) async {
      final attendance = _FakeAttendance();
      await open(tester, attendance, hrScreen);
      expect(find.text('Field\nIn: 2026-12-29 01:30'), findsOneWidget);

      await fillIn(tester);
      expect(find.text('Date: 2026-12-29'), findsOneWidget);
      await tap(tester, 'Save');

      expect(attendance.corrections, ['at-1 2026-12-29T12:30:00.000Z Forgot']);
      expect(find.text('Check-out saved.'), findsOneWidget);
      expect(find.text('No missed check-outs.'), findsOneWidget);
    });

    testWidgets('hears when the payroll of that month is finalized', (tester) async {
      final attendance = _FakeAttendance()..finalizedMonths = ['2026-12'];
      await open(tester, attendance, hrScreen);
      await fillIn(tester);
      await tap(tester, 'Save');
      expect(find.text('Payroll Already Finalized'), findsOneWidget);
      expect(find.textContaining('The payroll of 2026-12 does not include'), findsOneWidget);
      await tap(tester, 'OK');
      expect(find.text('No missed check-outs.'), findsOneWidget);
    });

    testWidgets('is asked for a time and a reason', (tester) async {
      final attendance = _FakeAttendance();
      await open(tester, attendance, hrScreen);
      await tap(tester, 'Ravi Kumar (EMP-001)');

      await tap(tester, 'Save');
      expect(find.text('Select the check-out time.'), findsOneWidget);

      await tap(tester, 'Time: Not set');
      await tap(tester, 'OK');
      await tap(tester, 'Save');
      expect(find.text('Enter a reason.'), findsOneWidget);

      await tap(tester, 'Cancel');
      expect(attendance.corrections, isEmpty);
    });

    testWidgets('can choose the next day for a night shift', (tester) async {
      // 22:00 on 28 December in India.
      final attendance = _FakeAttendance()..checkInAt = '2026-12-28T16:30:00.000Z';
      await open(tester, attendance, hrScreen);
      await fillIn(tester);
      await tap(tester, 'Save');
      expect(find.text('Check-out must be after the check-in.'), findsOneWidget);

      await tap(tester, 'Date: 2026-12-28');
      await tap(tester, '29');
      await tap(tester, 'OK');
      expect(find.text('Check-out must be after the check-in.'), findsNothing);
      await tap(tester, 'Save');
      expect(attendance.corrections, ['at-1 2026-12-29T12:30:00.000Z Forgot']);
    });

    testWidgets('cannot correct their own record', (tester) async {
      const own = HrMissedCheckOutsScreen(currentUserId: 'emp-1');
      await open(tester, _FakeAttendance(), own);
      expect(
        find.textContaining('Another HR user or an admin must correct this.'),
        findsOneWidget,
      );
      await tap(tester, 'Ravi Kumar (EMP-001)');
      expect(find.byType(AlertDialog), findsNothing);
    });

    testWidgets('sees why a correction was refused', (tester) async {
      final attendance = _FakeAttendance()
        ..refusal = 'Attendance record not found';
      await open(tester, attendance, hrScreen);
      await fillIn(tester);
      await tap(tester, 'Save');

      expect(find.text('Attendance record not found.'), findsOneWidget);
      expect(find.text('Check-out saved.'), findsNothing);
      expect(find.text('Ravi Kumar (EMP-001)'), findsOneWidget);
    });
  });

  group('home screen', () {
    Future<void> openHome(
      WidgetTester tester,
      Map<String, dynamic> today, {
      String role = 'EMPLOYEE',
    }) =>
        open(
          tester,
          _FakeAttendance(today),
          RoleHomeScreen(
            user: AuthUser.fromJson({
              'id': 'u-1',
              'employeeCode': 'E1',
              'name': 'Test',
              'phone': '1',
              'role': role,
            }),
            deviceId: 'd-1',
          ),
        );

    bool canTap(WidgetTester tester, String title) =>
        tester.widget<ListTile>(find.widgetWithText(ListTile, title)).onTap != null;

    testWidgets('allows a check-in after a forgotten check-out', (tester) async {
      await openHome(
        tester,
        {'state': 'NOT_CHECKED_IN', 'missedCheckOutDate': '2026-12-29'},
      );
      expect(canTap(tester, 'Selfie Check-In'), isTrue);
      expect(
        find.text('No check-out on 2026-12-29. HR will correct it.'),
        findsOneWidget,
      );
      expect(find.text('Missed Check-Outs'), findsNothing);
    });

    testWidgets('shows a leave day', (tester) async {
      await openHome(tester, {'state': 'ON_LEAVE', 'missedCheckOutDate': null});
      expect(canTap(tester, 'On Leave Today'), isFalse);
      expect(find.textContaining('No check-out'), findsNothing);
    });

    testWidgets('leads HR to the missed check-outs', (tester) async {
      tester.view
        ..physicalSize = const Size(800, 3000)
        ..devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await openHome(tester, {'state': 'NOT_CHECKED_IN'}, role: 'HR');
      await tap(tester, 'Missed Check-Outs');
      expect(find.byType(HrMissedCheckOutsScreen), findsOneWidget);
    });
  });
}
