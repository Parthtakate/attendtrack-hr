import 'package:attendtrack/features/attendance/attendance_repository.dart';
import 'package:attendtrack/features/hr/hr_attendance_overview_screen.dart';
import 'package:attendtrack/features/supervisor/supervisor_team_attendance_screen.dart';
import 'package:attendtrack/shared/ist_time.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

class _FakeAttendance extends AttendanceRepository {
  _FakeAttendance() : super(Dio());

  String? noLocationSince = '2026-12-30T08:35:00.000Z';

  @override
  Future<List<Map<String, dynamic>>> getAttendanceHistory({
    String? employeeId,
    int? month,
    int? year,
    String? date,
    int page = 1,
    int limit = 31,
  }) async =>
      [
        _record('Ravi Kumar', 'EMP-001', noLocationSince),
        _record('Asha Patel', 'EMP-002', null),
      ];

  Map<String, dynamic> _record(String name, String code, String? since) => {
        'id': 'at-$code',
        'employeeId': 'id-$code',
        'employee': {'name': name, 'employeeCode': code, 'department': 'Field'},
        'date': '2026-12-30T00:00:00.000Z',
        'checkInAt': '2026-12-30T03:45:00.000Z',
        'checkOutAt': null,
        'status': 'PRESENT',
        'noLocationSince': since,
      };
}

void main() {
  const warning = 'No location received since 14:05';
  const screens = <String, Widget>{
    'Team Attendance': SupervisorTeamAttendanceScreen(),
    'HR Attendance Overview': HrAttendanceOverviewScreen(),
  };

  screens.forEach((name, screen) {
    testWidgets('$name warns until a location arrives', (tester) async {
      // Narrow with large text; high, because the test font is very wide.
      tester.view
        ..physicalSize = const Size(320, 4000)
        ..devicePixelRatio = 1;
      tester.platformDispatcher.textScaleFactorTestValue = 1.5;
      addTearDown(tester.view.reset);
      addTearDown(tester.platformDispatcher.clearAllTestValues);

      final attendance = _FakeAttendance();
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            attendanceRepositoryProvider.overrideWithValue(attendance),
          ],
          child: MaterialApp(home: screen),
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.descendant(
          of: find.widgetWithText(ListTile, 'Ravi Kumar (EMP-001)'),
          matching: find.text(warning),
        ),
        findsOneWidget,
      );
      expect(find.text('Asha Patel (EMP-002)'), findsOneWidget);
      expect(find.text(warning), findsOneWidget);
      expect(find.textContaining('In: 09:15'), findsNWidgets(2));

      await tester.tap(find.text('Ravi Kumar (EMP-001)'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Time: 2026-12-30 09:15'), findsOneWidget);
      await tester.pageBack();
      await tester.pumpAndSettle();

      attendance.noLocationSince = null;
      tester
          .state<RefreshIndicatorState>(find.byType(RefreshIndicator))
          .show();
      await tester.pumpAndSettle();
      expect(find.text('Ravi Kumar (EMP-001)'), findsOneWidget);
      expect(find.text(warning), findsNothing);
    });
  });

  test('times are shown in India time', () {
    expect(formatIstTime('2026-12-30T20:00:00.000Z'), '01:30');
    expect(
      formatIstDateTime('2026-12-30T20:00:00.000Z'),
      '2026-12-31 01:30',
    );
    expect(formatIstTime(null), '--');
    expect(formatIstTime('unknown'), '--');
  });
}
