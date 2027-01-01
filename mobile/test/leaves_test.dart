import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:attendtrack/features/leaves/apply_leave_screen.dart';
import 'package:attendtrack/features/leaves/leave_balances_screen.dart';
import 'package:attendtrack/features/leaves/leave_details_screen.dart';
import 'package:attendtrack/features/leaves/leave_labels.dart';
import 'package:attendtrack/features/leaves/leaves_dashboard_screen.dart';
import 'package:attendtrack/features/leaves/leaves_repository.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

final _request = RequestOptions(path: '/');
final _offline = DioException(
  requestOptions: _request,
  type: DioExceptionType.connectionError,
);

DioException _refused(String message) => DioException.badResponse(
      statusCode: 409,
      requestOptions: _request,
      response: Response<dynamic>(
        requestOptions: _request,
        statusCode: 409,
        data: {
          'error': {'code': 'CONFLICT', 'message': message},
        },
      ),
    );

/// Answers like the server and writes down what it was asked to do.
class _FakeLeaves extends LeavesRepository {
  _FakeLeaves() : super(Dio());

  final calls = <String>[];
  final requestKeys = <String>[];
  Object? error;
  Completer<void>? hold;
  int total = 1;
  List<String> finalizedMonths = [];
  Map<String, dynamic> preview = {
    'days': 2,
    'daysOff': 1,
    'balances': [
      {'year': 2026, 'needed': 2, 'isSet': true, 'available': 4.5},
    ],
  };
  Map<String, dynamic> leave = {
    'id': 'lv-1',
    'employeeId': 'emp-1',
    'employee': {
      'name': 'Ravi Kumar',
      'employeeCode': 'EMP-001',
      'department': 'Field'
    },
    'type': 'CASUAL',
    'startDate': '2026-12-28T00:00:00.000Z',
    'endDate': '2026-12-29T00:00:00.000Z',
    'isHalfDay': false,
    'days': 2,
    'reason': 'Family function',
    'status': 'PENDING',
    'createdAt': '2026-12-20T04:30:00.000Z',
    'balance': {'year': 2026, 'available': 2.5, 'pending': 2},
    'history': [
      {
        'action': 'LEAVE_SUBMITTED',
        'by': 'Ravi Kumar',
        'at': '2026-12-20T04:30:00.000Z',
        'startDate': '2026-12-28',
        'endDate': '2026-12-29',
        'days': 2,
        'note': 'Family function',
      },
    ],
  };
  final people = <Map<String, dynamic>>[
    {
      'id': 'emp-1',
      'name': 'Ravi Kumar',
      'employeeCode': 'EMP-001',
      'balances': [
        {
          'leaveType': 'CASUAL',
          'isSet': true,
          'totalAllowed': 12,
          'available': 9.5
        },
        {
          'leaveType': 'SICK',
          'isSet': false,
          'totalAllowed': 0,
          'available': 0
        },
        {
          'leaveType': 'EARNED',
          'isSet': false,
          'totalAllowed': 0,
          'available': 0
        },
      ],
    },
    {
      'id': 'hr-1',
      'name': 'Asha',
      'employeeCode': 'HR-001',
      'balances': <dynamic>[]
    },
  ];

  Future<T> _answer<T>(String call, T value) async {
    calls.add(call);
    await hold?.future;
    if (error != null) throw error!;
    return value;
  }

  @override
  Future<List<Map<String, dynamic>>> getBalances(String employeeId, int year) =>
      _answer('balances $employeeId', [
        {
          'leaveType': 'CASUAL',
          'isSet': true,
          'totalAllowed': 12,
          'used': 2.5,
          'pending': 1,
          'available': 8.5,
        },
        {'leaveType': 'SICK', 'isSet': false},
      ]);

  @override
  Future<ListPage> getLeaves({
    String? employeeId,
    String? status,
    bool cancelRequested = false,
    int page = 1,
  }) =>
      _answer('list $employeeId $status $cancelRequested $page', (
        items: [
          {...leave, 'id': 'lv-$page'},
        ],
        total: total,
      ));

  @override
  Future<Map<String, dynamic>> getLeave(String leaveId) =>
      _answer('open $leaveId', leave);

  @override
  Future<Map<String, dynamic>> previewLeave({
    required String type,
    required String startDate,
    required String endDate,
    required bool isHalfDay,
  }) =>
      _answer('preview $type $isHalfDay ${startDate == endDate}', preview);

  @override
  Future<void> applyLeave({
    required String type,
    required String startDate,
    required String endDate,
    required String? halfDaySession,
    required String reason,
    required String requestKey,
  }) {
    requestKeys.add(requestKey);
    return _answer('apply $type $halfDaySession $reason', null);
  }

  Future<Map<String, dynamic>> _change(String call) =>
      _answer(call, {'finalizedPayrollMonths': finalizedMonths});

  @override
  Future<Map<String, dynamic>> approveLeave(String leaveId,
          {String note = ''}) =>
      _change('approve $leaveId "$note"');

  @override
  Future<Map<String, dynamic>> rejectLeave(String leaveId,
          {required String note}) =>
      _change('reject $leaveId "$note"');

  @override
  Future<Map<String, dynamic>> cancelLeave(String leaveId,
          {String reason = ''}) =>
      _change('cancel $leaveId "$reason"');

  @override
  Future<Map<String, dynamic>> keepLeave(String leaveId,
          {required String note}) =>
      _change('keep $leaveId "$note"');

  @override
  Future<Map<String, dynamic>> shortenLeave(
    String leaveId, {
    required String startDate,
    required String endDate,
    required String reason,
  }) =>
      _change('shorten $leaveId $startDate $endDate "$reason"');

  @override
  Future<ListPage> listBalances(
          {required int year, String search = '', int page = 1}) =>
      _answer('people "$search" $page', (items: people, total: people.length));

  @override
  Future<void> setAllowance({
    required String employeeId,
    required String leaveType,
    required int year,
    required num totalAllowed,
  }) =>
      _answer('set $employeeId $leaveType $totalAllowed', null);

  @override
  Future<int> setAllowanceForEveryone({
    required String leaveType,
    required int year,
    required num totalAllowed,
  }) =>
      _answer('set everyone $leaveType $totalAllowed', 20);
}

class _FakeApi implements HttpClientAdapter {
  final requests = <String>[];
  Map<String, dynamic> headers = {};

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    headers = options.headers;
    requests
        .add('${options.method} ${options.uri} ${jsonEncode(options.data)}');
    return ResponseBody.fromString(
      '{"data": {"items": [{"id": "lv-1"}], "meta": {"total": 7}, "changed": 3}}',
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
  late _FakeLeaves leaves;
  setUp(() => leaves = _FakeLeaves());

  Future<void> open(WidgetTester tester, Widget screen) async {
    tester.view
      ..physicalSize = const Size(420, 1600)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [leavesRepositoryProvider.overrideWithValue(leaves)],
        child: MaterialApp(home: screen),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> tap(WidgetTester tester, String text) async {
    await tester.tap(find.text(text).last);
    await tester.pumpAndSettle();
  }

  Finder button(String text) => find.ancestor(
        of: find.text(text),
        matching: find.byWidgetPredicate((w) => w is ButtonStyleButton),
      );

  Future<void> openList(WidgetTester tester, String role, LeaveView view) =>
      open(
        tester,
        LeavesDashboardScreen(
          currentUserId: view == LeaveView.own ? 'emp-1' : 'other-1',
          currentUserRole: role,
          view: view,
        ),
      );

  Future<void> openDetails(WidgetTester tester, String role,
          {String id = 'hr-1'}) =>
      open(
        tester,
        LeaveDetailsScreen(
          leaveId: 'lv-1',
          currentUserId: id,
          currentUserRole: role,
          onUpdated: () => leaves.calls.add('reload list'),
        ),
      );

  test('the server gets the requests it expects', () async {
    final api = _FakeApi();
    final repo = LeavesRepository(
      Dio(BaseOptions(baseUrl: 'http://api'))..httpClientAdapter = api,
    );
    final page = await repo.getLeaves(cancelRequested: true, page: 2);
    expect(page.total, 7);
    expect(page.items, [
      {'id': 'lv-1'},
    ]);
    await repo.getLeaves(employeeId: 'emp-1', status: 'PENDING');
    await repo.previewLeave(
      type: 'SICK',
      startDate: '2026-12-28',
      endDate: '2026-12-29',
      isHalfDay: false,
    );
    await repo.applyLeave(
      type: 'SICK',
      startDate: '2026-12-28',
      endDate: '2026-12-28',
      halfDaySession: 'SECOND_HALF',
      reason: 'Fever',
      requestKey: 'key-1',
    );
    expect(api.headers['x-idempotency-key'], 'key-1');
    await repo.approveLeave('lv-1');
    await repo.rejectLeave('lv-1', note: 'Busy');
    await repo.cancelLeave('lv-1', reason: 'Trip is off');
    await repo.keepLeave('lv-1', note: 'Replaced');
    await repo.shortenLeave(
      'lv-1',
      startDate: '2026-12-28',
      endDate: '2026-12-28',
      reason: 'Back early',
    );
    await repo.listBalances(year: 2027, search: 'ravi');
    await repo.setAllowance(
      employeeId: 'emp-1',
      leaveType: 'CASUAL',
      year: 2027,
      totalAllowed: 7.5,
    );
    expect(
      await repo.setAllowanceForEveryone(
          leaveType: 'SICK', year: 2027, totalAllowed: 6),
      3,
    );
    expect(api.requests, [
      'GET http://api/leaves?cancelRequested=true&page=2 null',
      'GET http://api/leaves?employeeId=emp-1&status=PENDING&page=1 null',
      'POST http://api/leaves/preview {"type":"SICK","startDate":"2026-12-28","endDate":"2026-12-29",'
          '"isHalfDay":false}',
      'POST http://api/leaves {"type":"SICK","startDate":"2026-12-28","endDate":"2026-12-28",'
          '"isHalfDay":true,"halfDaySession":"SECOND_HALF","reason":"Fever"}',
      'PATCH http://api/leaves/lv-1/approve {}',
      'PATCH http://api/leaves/lv-1/reject {"reviewNote":"Busy"}',
      'PATCH http://api/leaves/lv-1/cancel {"reason":"Trip is off"}',
      'PATCH http://api/leaves/lv-1/decline-cancel {"reviewNote":"Replaced"}',
      'PATCH http://api/leaves/lv-1/shorten '
          '{"startDate":"2026-12-28","endDate":"2026-12-28","reason":"Back early"}',
      'GET http://api/leaves/balances?year=2027&search=ravi&page=1 null',
      'PUT http://api/leaves/balances/emp-1 {"leaveType":"CASUAL","year":2027,"totalAllowed":7.5}',
      'PUT http://api/leaves/balances {"leaveType":"SICK","year":2027,"totalAllowed":6}',
    ]);
  });

  test('days are written the way people say them', () {
    expect(
      [0, 0.5, 1, 1.0, 1.5, 12].map(daysText),
      ['0 days', '0.5 day', '1 day', '1 day', '1.5 days', '12 days'],
    );
    expect(
      leavePeriod({
        'startDate': '2026-12-28',
        'endDate': '2026-12-28',
        'days': 0.5,
        'isHalfDay': true,
        'halfDaySession': 'FIRST_HALF',
      }),
      '2026-12-28 • 0.5 day (first half)',
    );
  });

  group('my leave', () {
    testWidgets('shows balances and only the own requests', (tester) async {
      await openList(tester, 'HR', LeaveView.own);
      expect(leaves.calls, ['balances emp-1', 'list emp-1 null false 1']);
      expect(find.text('Used 2.5 of 12 days • 1 waiting for approval'),
          findsOneWidget);
      expect(find.text('8.5 days left'), findsOneWidget);
      expect(find.text('HR has not set this up yet.'), findsOneWidget);
      expect(
        find.text('2026-12-28 to 2026-12-29 • 2 days\nFamily function'),
        findsOneWidget,
      );
    });

    testWidgets('can be tried again after an error', (tester) async {
      leaves.error = _offline;
      await openList(tester, 'EMPLOYEE', LeaveView.own);
      expect(find.text('No internet connection. Please check your network.'),
          findsOneWidget);
      leaves.error = null;
      await tap(tester, 'Retry');
      expect(find.text('8.5 days left'), findsOneWidget);
    });
  });

  group('lists for others', () {
    testWidgets('HR starts with what waits, and can filter and load more',
        (tester) async {
      leaves.total = 2;
      await openList(tester, 'HR', LeaveView.company);
      expect(find.text('Ravi Kumar (EMP-001)'), findsOneWidget);
      expect(find.text('Apply Leave'), findsNothing);
      await tap(tester, 'Show More');
      expect(find.text('Ravi Kumar (EMP-001)'), findsNWidgets(2));
      expect(find.text('Show More'), findsNothing);
      await tap(tester, 'Asked to Cancel');
      expect(leaves.calls, [
        'list null PENDING false 1',
        'list null PENDING false 2',
        'list null null true 1',
      ]);
    });

    testWidgets('a supervisor can look but not decide', (tester) async {
      await openList(tester, 'SUPERVISOR', LeaveView.team);
      expect(find.text('Team Leave'), findsOneWidget);
      await tap(tester, 'Ravi Kumar (EMP-001)');
      expect(find.text('Leave Details'), findsOneWidget);
      expect(find.byType(FilledButton), findsNothing);
      expect(find.byType(OutlinedButton), findsNothing);
    });
  });

  group('applying', () {
    Future<void> openForm(WidgetTester tester) =>
        open(tester, const ApplyLeaveScreen());
    bool canSubmit(WidgetTester tester) =>
        tester.widget<FilledButton>(find.byType(FilledButton)).onPressed !=
        null;

    testWidgets('shows the days the server counts and sends a half day',
        (tester) async {
      await openForm(tester);
      expect(find.text('Leave Duration: 2 days'), findsOneWidget);
      expect(
        find.text(
            '1 day off (weekly off or holiday) not counted\n4.5 days left in 2026'),
        findsOneWidget,
      );
      await tap(tester, 'Half-Day');
      expect(find.textContaining('End Date'), findsNothing);
      await tap(tester, 'Second half');
      await tap(tester, 'Submit Leave Request');
      expect(find.text('Enter a reason.'), findsOneWidget);

      await tester.enterText(find.byType(TextField).last, ' Fever ');
      await tap(tester, 'Submit Leave Request');
      expect(leaves.calls.last, 'apply CASUAL SECOND_HALF Fever');
      expect(leaves.calls, contains('preview CASUAL true true'));
    });

    testWidgets('blocks leave that cannot be granted', (tester) async {
      final balance =
          (leaves.preview['balances'] as List).first as Map<String, dynamic>;
      balance['available'] = 1;
      await openForm(tester);
      expect(find.text('Not enough Casual Leave for 2026: 1 day left.'),
          findsOneWidget);
      expect(canSubmit(tester), isFalse);

      balance['isSet'] = false;
      await tap(tester, 'Half-Day');
      expect(find.text('HR has not set up Casual Leave for 2026 yet.'),
          findsOneWidget);
      expect(canSubmit(tester), isFalse);

      leaves.preview = {'days': 0, 'daysOff': 1, 'balances': <dynamic>[]};
      await tap(tester, 'Half-Day');
      expect(
        find.text('These dates are days off, so no leave is needed.'),
        findsOneWidget,
      );
      expect(canSubmit(tester), isFalse);
    });

    testWidgets('sends one request, however often it is tapped or repeated',
        (tester) async {
      await openForm(tester);
      await tester.enterText(find.byType(TextField).last, 'Fever');
      leaves
        ..error = _offline
        ..hold = Completer();
      await tester.tap(find.text('Submit Leave Request'));
      await tester.pump();
      expect(find.text('Submitting...'), findsOneWidget);
      await tester.tap(find.text('Submitting...'));
      leaves.hold!.complete();
      await tester.pumpAndSettle();
      expect(leaves.requestKeys, hasLength(1));
      expect(find.text('No internet connection. Please check your network.'),
          findsOneWidget);

      leaves.error = _refused('This leave overlaps with other leave');
      await tap(tester, 'Submit Leave Request');
      expect(
          find.text('This leave overlaps with other leave.'), findsOneWidget);
      expect(leaves.requestKeys.toSet(), hasLength(1));

      await tester.enterText(find.byType(TextField).last, 'Flu');
      await tap(tester, 'Submit Leave Request');
      expect(leaves.requestKeys.toSet(), hasLength(2));
    });
  });

  group('details', () {
    testWidgets('show everything HR needs and approve with a note',
        (tester) async {
      await openDetails(tester, 'HR');
      for (final text in [
        'Ravi Kumar (EMP-001)',
        'Casual Leave',
        '2026-12-28 to 2026-12-29 • 2 days',
        '2.5 days left, without 2 waiting for approval',
        'Requested',
      ]) {
        expect(find.text(text), findsOneWidget);
      }
      await tap(tester, 'Approve');
      await tester.enterText(find.byType(TextField), 'Enjoy');
      await tap(tester, 'Approve');
      expect(leaves.calls, [
        'open lv-1',
        'approve lv-1 "Enjoy"',
        'reload list',
        'open lv-1',
      ]);
      expect(find.text('Leave approved.'), findsOneWidget);
    });

    testWidgets('update the list even if the page is closed while saving',
        (tester) async {
      await open(tester, const Text('List'));
      final navigator = tester.state<NavigatorState>(find.byType(Navigator));
      unawaited(
        navigator.push(
          MaterialPageRoute<void>(
            builder: (_) => LeaveDetailsScreen(
              leaveId: 'lv-1',
              currentUserId: 'hr-1',
              currentUserRole: 'HR',
              onUpdated: () => leaves.calls.add('reload list'),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tap(tester, 'Approve');
      leaves.hold = Completer();
      await tester.tap(find.text('Approve').last);
      await tester.pump(const Duration(seconds: 1));
      navigator.pop();
      await tester.pumpAndSettle();
      leaves.hold!.complete();
      await tester.pumpAndSettle();
      expect(leaves.calls.last, 'reload list');
    });

    testWidgets('need a reason to reject, and say why the server refuses',
        (tester) async {
      await openDetails(tester, 'ADMIN');
      await tap(tester, 'Reject');
      await tap(tester, 'Reject');
      expect(find.text('Enter a reason.'), findsOneWidget);
      await tap(tester, 'Cancel');
      expect(leaves.calls, ['open lv-1']);

      await tap(tester, 'Reject');
      await tester.enterText(find.byType(TextField), 'Audit week');
      leaves
        ..error = _refused('This leave was already approved')
        ..hold = Completer();
      await tester.tap(find.text('Reject').last);
      await tester.pump(const Duration(seconds: 1));
      expect(tester.widget<ButtonStyleButton>(button('Approve')).onPressed,
          isNull);
      expect(find.text('Saving...'), findsOneWidget);
      leaves.hold!.complete();
      await tester.pumpAndSettle();
      expect(leaves.calls, contains('reject lv-1 "Audit week"'));
      expect(find.text('This leave was already approved.'), findsWidgets);
    });

    testWidgets('never let HR decide about their own leave', (tester) async {
      await openDetails(tester, 'HR', id: 'emp-1');
      expect(find.text('Approve'), findsNothing);
      expect(find.text('Reject'), findsNothing);
      expect(
        find.text('Another HR user or an admin must decide about your leave.'),
        findsOneWidget,
      );
      await tap(tester, 'Withdraw Request');
      await tap(tester, 'Withdraw');
      expect(leaves.calls, contains('cancel lv-1 ""'));
    });

    testWidgets('let an employee ask for a cancellation once', (tester) async {
      leaves.leave = {...leaves.leave, 'status': 'APPROVED'};
      await openDetails(tester, 'EMPLOYEE', id: 'emp-1');
      await tap(tester, 'Ask to Cancel');
      await tester.enterText(find.byType(TextField), 'Trip is off');
      leaves.leave = {
        ...leaves.leave,
        'cancelRequestedAt': '2026-12-21T04:30:00.000Z',
        'cancelRequestReason': 'Trip is off',
      };
      await tap(tester, 'Send');
      expect(leaves.calls, contains('cancel lv-1 "Trip is off"'));
      expect(find.text('Trip is off'), findsOneWidget);
      expect(find.text('Ask to Cancel'), findsNothing);
    });

    testWidgets('let HR answer a cancellation and warn about payroll',
        (tester) async {
      leaves
        ..leave = {
          ...leaves.leave,
          'status': 'APPROVED',
          'cancelRequestedAt': '2026-12-21T04:30:00.000Z',
        }
        ..finalizedMonths = ['2026-12'];
      await openDetails(tester, 'HR');
      await tap(tester, 'Keep Leave');
      await tester.enterText(find.byType(TextField), 'Replaced');
      await tap(tester, 'Keep Leave');
      expect(leaves.calls, contains('keep lv-1 "Replaced"'));
      await tap(tester, 'OK');

      await tap(tester, 'Cancel Leave');
      expect(find.text('2 days will be given back.'), findsOneWidget);
      await tester.enterText(find.byType(TextField), 'Agreed');
      await tap(tester, 'Cancel Leave');
      expect(leaves.calls, contains('cancel lv-1 "Agreed"'));
      expect(find.textContaining('The payroll of 2026-12 does not include'),
          findsOneWidget);
    });

    testWidgets('shorten a leave to fewer days', (tester) async {
      leaves.leave = {...leaves.leave, 'status': 'APPROVED'};
      await openDetails(tester, 'HR');
      await tap(tester, 'Shorten Leave');
      await tester.enterText(find.byType(TextField), 'Back early');
      await tap(tester, 'Shorten');
      expect(
          find.text('Choose a later start or an earlier end.'), findsOneWidget);
      await tap(tester, 'End Date: 2026-12-29');
      await tap(tester, '28');
      await tap(tester, 'OK');
      await tap(tester, 'Shorten');
      expect(leaves.calls,
          contains('shorten lv-1 2026-12-28 2026-12-28 "Back early"'));
    });
  });

  group('balances', () {
    Future<void> openBalances(WidgetTester tester) => open(
          tester,
          const LeaveBalancesScreen(currentUserId: 'hr-1'),
        );

    testWidgets('are changed per person, but not for HR themselves',
        (tester) async {
      await openBalances(tester);
      expect(find.textContaining('Casual Leave: 9.5 of 12 days left'),
          findsOneWidget);
      await tap(tester, 'Asha (HR-001)');
      expect(find.byType(AlertDialog), findsNothing);

      await tap(tester, 'Ravi Kumar (EMP-001)');
      final fields = find.descendant(
        of: find.byType(AlertDialog),
        matching: find.byType(TextField),
      );
      await tester.enterText(fields.at(1), '7.3');
      await tap(tester, 'Save');
      expect(
        find.text('Enter whole or half days, for example 12 or 7.5.'),
        findsOneWidget,
      );
      await tester.enterText(fields.at(1), '7.5');
      await tap(tester, 'Save');
      expect(leaves.calls.where((c) => c.startsWith('set')),
          ['set emp-1 SICK 7.5']);
      expect(find.text('Leave balance saved.'), findsOneWidget);
    });

    testWidgets('are set for everyone at once', (tester) async {
      await openBalances(tester);
      await tap(tester, 'Set for All');
      await tester.enterText(
        find
            .descendant(
                of: find.byType(AlertDialog), matching: find.byType(TextField))
            .first,
        '12',
      );
      await tap(tester, 'Save');
      expect(leaves.calls, contains('set everyone CASUAL 12'));
      expect(find.text('Employees updated. Casual Leave: 20.'), findsOneWidget);
    });
  });
}
