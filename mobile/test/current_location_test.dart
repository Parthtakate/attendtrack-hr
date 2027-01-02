import 'package:attendtrack/core/network/dio_client.dart';
import 'package:attendtrack/features/attendance/attendance_details_screen.dart';
import 'package:attendtrack/features/auth/auth_repository.dart';
import 'package:attendtrack/shared/ist_time.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final now = DateTime.now().toUtc();
  String ago(int minutes) =>
      now.subtract(Duration(minutes: minutes)).toIso8601String();

  Map<String, dynamic> record({String? checkOutAt, int checkedInMinutes = 90}) => {
        'id': 'att-1',
        'employeeId': 'emp-1',
        'employee': {'id': 'emp-1', 'name': 'Ravi', 'employeeCode': 'EMP-1'},
        'date': '${istDateString()}T00:00:00.000Z',
        'status': 'PRESENT',
        'checkInAt': ago(checkedInMinutes),
        'checkOutAt': checkOutAt,
        'checkInLat': '19.1',
        'checkInLng': '72.8',
      };

  late List<RequestOptions> sent;

  /// What the admin sees after opening [attendance] in the overview.
  Future<void> open(
    WidgetTester tester,
    Map<String, dynamic> attendance, {
    String? lastLocationAt,
    bool isCheckedIn = true,
  }) async {
    sent = [];
    final dio = Dio();
    dio.interceptors.add(InterceptorsWrapper(onRequest: (options, handler) {
      sent.add(options);
      handler.resolve(Response<Map<String, dynamic>>(
        requestOptions: options,
        statusCode: 200,
        data: {
          'data': {
            'employeeId': 'emp-1',
            'date': istDateString(),
            'totalDistanceMetres': 900,
            'lastLocationAt': lastLocationAt,
            'isCheckedIn': isCheckedIn,
            'points': [
              {'type': 'CHECK_IN', 'lat': 19.1, 'lng': 72.8, 'timestamp': ago(90)},
              {'type': 'PING', 'lat': 19.11, 'lng': 72.81, 'timestamp': ago(60)},
            ],
          },
        },
      ));
    }));
    await tester.pumpWidget(ProviderScope(
      overrides: [
        dioClientProvider.overrideWithValue(dio),
        currentUserProvider.overrideWith(
          (_) => AuthUser(id: 'adm-1', name: 'Admin', phone: '+91', role: 'ADMIN'),
        ),
      ],
      child: MaterialApp(home: AttendanceDetailsScreen(record: attendance)),
    ));
    await tester.pumpAndSettle();
  }

  Future<void> showMap(WidgetTester tester) async {
    // Tests have no internet, so the pictures of the map cannot be loaded.
    final report = FlutterError.onError;
    FlutterError.onError = (details) {
      if (!details.exceptionAsString().contains('tile.openstreetmap.org')) {
        report?.call(details);
      }
    };
    await tester.tap(find.text('Current Location'));
    await tester.pumpAndSettle();
    FlutterError.onError = report;
  }

  testWidgets('an admin sees where a checked-in employee is', (tester) async {
    await open(tester, record());
    await showMap(tester);

    expect(sent.single.path, '/location/timeline');
    expect(sent.single.queryParameters, {
      'employeeId': 'emp-1',
      'date': istDateString(),
    });
    expect(find.text('Ravi (EMP-1)'), findsOneWidget);
    expect(
      find.text('Last updated: ${formatIstTime(ago(60))} • Every 30 minutes'),
      findsOneWidget,
    );
    // Only the last point on the map is marked as the current one.
    expect(
      find.descendant(
        of: find.byType(FlutterMap),
        matching: find.byIcon(Icons.my_location),
      ),
      findsOneWidget,
    );
  });

  testWidgets('the time is right for someone who has not moved', (tester) async {
    await open(tester, record(), lastLocationAt: ago(5));
    await showMap(tester);

    expect(find.textContaining('Last updated: ${formatIstTime(ago(5))}'), findsOneWidget);
  });

  testWidgets('no current location when HR has just closed the shift', (tester) async {
    await open(tester, record(), isCheckedIn: false);
    await showMap(tester);

    expect(find.byType(FlutterMap), findsOneWidget);
    expect(find.text('Current Location'), findsNothing);
    expect(find.byIcon(Icons.my_location), findsNothing);
  });

  testWidgets('no current location after the check-out', (tester) async {
    await open(tester, record(checkOutAt: ago(1)));
    expect(find.text('Current Location'), findsNothing);
  });

  testWidgets('no current location for a forgotten check-out', (tester) async {
    await open(tester, record(checkedInMinutes: 17 * 60));
    expect(find.text('Current Location'), findsNothing);
  });
}
