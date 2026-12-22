import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:attendtrack/features/field_visits/field_visit_dashboard_screen.dart';
import 'package:attendtrack/features/field_visits/field_visit_models.dart';
import 'package:attendtrack/features/field_visits/field_visit_repository.dart';

class _FakeFieldVisitRepository extends FieldVisitRepository {
  _FakeFieldVisitRepository() : super(Dio());

  @override
  Future<List<OfflineVisitAction>> getOfflineActions() async => [];

  @override
  Future<List<FieldVisit>> listVisits({FieldVisitStatus? status}) async {
    return [
      FieldVisit(
        id: 'fv-1',
        title: 'Site Inspection',
        purpose: 'Verify warehouse',
        employeeId: 'emp-1',
        employeeName: 'Ravi Kumar',
        visitDate: '2026-12-20',
        scheduledTime: '10:30 AM',
        customerName: 'Acme Corp',
        address: 'Mumbai',
      ),
    ];
  }
}

void main() {
  testWidgets('FieldVisitDashboardScreen renders visits for EMPLOYEE',
      (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          fieldVisitRepositoryProvider
              .overrideWithValue(_FakeFieldVisitRepository()),
        ],
        child: const MaterialApp(
          home: FieldVisitDashboardScreen(
            currentUserId: 'emp-1',
            currentUserRole: 'EMPLOYEE',
          ),
        ),
      ),
    );

    await tester.pumpAndSettle();
    expect(find.text('My Assigned Visits'), findsOneWidget);
    expect(find.text('Site Inspection'), findsOneWidget);
  });
}
