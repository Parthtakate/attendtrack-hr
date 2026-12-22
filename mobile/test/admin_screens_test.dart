import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:attendtrack/core/network/dio_client.dart';
import 'package:attendtrack/features/admin/office_locations_screen.dart';

Dio _createMockOfficeDio() {
  final dio = Dio();
  dio.interceptors.add(
    InterceptorsWrapper(
      onRequest: (options, handler) {
        handler.resolve(
          Response<Map<String, dynamic>>(
            requestOptions: options,
            statusCode: 200,
            data: {'data': <dynamic>[]},
          ),
        );
      },
    ),
  );
  return dio;
}

void main() {
  testWidgets('OfficeLocationsScreen denies access for null, HR, and EMPLOYEE roles',
      (tester) async {
    for (final role in <String?>[null, 'HR', 'EMPLOYEE']) {
      await tester.pumpWidget(
        ProviderScope(
          child: MaterialApp(
            home: OfficeLocationsScreen(currentUserRole: role),
          ),
        ),
      );
      expect(find.text('Access Denied: Admin only.'), findsOneWidget);
    }
  });

  testWidgets('OfficeLocationsScreen allows ADMIN role', (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          dioClientProvider.overrideWithValue(_createMockOfficeDio()),
        ],
        child: const MaterialApp(
          home: OfficeLocationsScreen(currentUserRole: 'ADMIN'),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Access Denied: Admin only.'), findsNothing);
    expect(find.text('Office Locations'), findsOneWidget);
  });
}
