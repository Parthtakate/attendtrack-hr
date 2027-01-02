import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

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
  Future<FieldVisitPage> listVisits({
    FieldVisitStatus? status,
    int page = 1,
  }) async {
    final items = [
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
    return (items: items, totalPages: 1);
  }
}

/// Three visits on two pages; the second page repeats one, as after a new visit.
class _TwoPagesRepository extends _FakeFieldVisitRepository {
  @override
  Future<FieldVisitPage> listVisits({
    FieldVisitStatus? status,
    int page = 1,
  }) async {
    FieldVisit visit(String id) => FieldVisit(
          id: id,
          title: 'Visit $id',
          purpose: 'Check',
          employeeId: 'emp-1',
          employeeName: 'Ravi Kumar',
          visitDate: '2026-12-20',
          scheduledTime: '10:30',
        );
    return (
      items: page == 1 ? [visit('3'), visit('2')] : [visit('2'), visit('1')],
      totalPages: 2,
    );
  }
}

/// The real repository, with the phone's database kept in memory.
class _OfflineRepository extends FieldVisitRepository {
  _OfflineRepository(_FakeApi api) : super(Dio()..httpClientAdapter = api);

  final saved = <String, OfflineVisitAction>{};

  @override
  Future<void> enqueueOfflineAction(OfflineVisitAction action) async =>
      saved[action.id] = OfflineVisitAction.fromMap(action.toMap());

  @override
  Future<List<OfflineVisitAction>> getOfflineActions() async =>
      saved.values.map((a) => OfflineVisitAction.fromMap(a.toMap())).toList()
        ..sort((a, b) => b.capturedAt.compareTo(a.capturedAt));
}

class _FakeApi implements HttpClientAdapter {
  /// Thrown for every request while set.
  Object? connectionError;

  /// Refuses status updates while set.
  (int, String)? refusal;

  /// The status updates that were tried.
  final updates = <Map<String, dynamic>>[];

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final isUpdate = options.method == 'PATCH';
    if (isUpdate) updates.add(Map<String, dynamic>.from(options.data as Map));
    if (connectionError != null) throw connectionError!;
    if (isUpdate && refusal != null) {
      final (status, message) = refusal!;
      return _json(status, {
        'success': false,
        'error': {'code': 'REFUSED', 'message': message},
      });
    }
    final visit = {
      'id': 'fv-1',
      'title': 'Site Inspection',
      'purpose': 'Verify warehouse',
      'employeeId': 'emp-1',
      'visitDate': '2026-12-20',
      'scheduledTime': '10:30 AM',
      'status': 'ASSIGNED',
    };
    return _json(200, {
      'data': options.path == '/field-visits' ? {'items': [visit]} : visit,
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

OfflineVisitAction _action(String id, String visitId, int minute) =>
    OfflineVisitAction(
      id: id,
      visitId: visitId,
      status: 'IN_PROGRESS',
      capturedAt: DateTime.utc(2026, 12, 30, 10, minute).toIso8601String(),
      idempotencyKey: id,
    );

void main() {
  testWidgets('Show More adds the visits of the next page once', (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          fieldVisitRepositoryProvider.overrideWithValue(_TwoPagesRepository()),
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
    expect(find.text('Visit 1'), findsNothing);

    await tester.tap(find.text('Show More'));
    await tester.pumpAndSettle();
    for (final id in ['3', '2', '1']) {
      expect(find.text('Visit $id'), findsOneWidget);
    }
    expect(find.text('Show More'), findsNothing);
  });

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

  group('without a connection', () {
    const savedMessage = 'Could not send now. Your update is saved on this '
        'phone and will be sent later.';
    const banner = '1 offline action(s) pending sync';
    final request = RequestOptions(path: '/');
    late _FakeApi api;
    late _OfflineRepository repo;

    setUp(() {
      api = _FakeApi();
      repo = _OfflineRepository(api);
    });

    Future<void> openDashboard(WidgetTester tester) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: [fieldVisitRepositoryProvider.overrideWithValue(repo)],
          child: const MaterialApp(
            home: FieldVisitDashboardScreen(
              currentUserId: 'emp-1',
              currentUserRole: 'EMPLOYEE',
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
    }

    Future<void> saveUpdate(WidgetTester tester) async {
      await tester.tap(find.text('Site Inspection'));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.widgetWithText(TextField, 'Visit Remarks'),
        'Gate was closed',
      );
      await tester.tap(find.text('Save Visit Update'));
      await tester.pumpAndSettle();
    }

    final connectionErrors = <String, Object>{
      'no connection': DioException.connectionError(
        requestOptions: request,
        reason: 'offline',
      ),
      'a timeout': DioException.receiveTimeout(
        timeout: const Duration(seconds: 15),
        requestOptions: request,
      ),
      'a dropped connection': const HttpException('Connection closed'),
    };
    connectionErrors.forEach((name, error) {
      testWidgets('$name keeps the update and sends it later', (tester) async {
        await openDashboard(tester);
        api.connectionError = error;
        await saveUpdate(tester);

        expect(find.text(savedMessage), findsOneWidget);
        expect(find.text(banner), findsOneWidget);
        expect(find.text('Site Inspection'), findsOneWidget);
        expect(repo.saved.values.single.userId, 'emp-1');

        // Trying again while still offline keeps both the update and the list.
        await tester.tap(find.text('Sync Now'));
        await tester.pumpAndSettle();
        expect(find.text(banner), findsOneWidget);
        expect(find.text('Site Inspection'), findsOneWidget);

        api.connectionError = null;
        await tester.tap(find.text('Sync Now'));
        await tester.pumpAndSettle();
        expect(find.text(banner), findsNothing);

        // Every try is the same request, so the API can tell it is a repeat.
        expect(api.updates, hasLength(3));
        expect(api.updates.first['remarks'], 'Gate was closed');
        expect(api.updates.first['idempotencyKey'], isNotEmpty);
        expect(api.updates[1], api.updates.first);
        expect(api.updates[2], api.updates.first);
      });
    });

    for (final (status, reason, message) in [
      (400, 'Visit is closed', 'Visit is closed.'),
      (403, 'Forbidden', "You don't have permission to perform this action."),
      (500, 'Error', 'Service temporarily unavailable. Please try again.'),
    ]) {
      testWidgets('a $status answer is shown, not kept', (tester) async {
        await openDashboard(tester);
        api.refusal = (status, reason);
        await saveUpdate(tester);

        expect(find.text(message), findsOneWidget);
        expect(find.text('Save Visit Update'), findsOneWidget);
        expect(repo.saved, isEmpty);
      });
    }

    testWidgets('the banner follows updates sent while saving', (tester) async {
      await repo.enqueueOfflineAction(_action('a', 'fv-1', 0));
      await openDashboard(tester);
      expect(find.text(banner), findsOneWidget);
      api.refusal = (400, 'Visit is closed');
      await saveUpdate(tester);
      await tester.pageBack();
      await tester.pumpAndSettle();
      expect(find.text(banner), findsNothing);
    });

    testWidgets('the banner shows when the list cannot load', (tester) async {
      await repo.enqueueOfflineAction(_action('a', 'fv-1', 0));
      api.connectionError = connectionErrors['no connection'];
      await openDashboard(tester);
      expect(find.text(banner), findsOneWidget);
    });

    test('a refused update is not sent again, a failed one is', () async {
      await repo.enqueueOfflineAction(_action('a', 'fv-1', 0));

      api.refusal = (500, 'Error');
      expect((await repo.syncPendingActions()).failed, 1);
      expect(repo.saved['a']!.syncStatus, 'SYNC_FAILED');

      api.refusal = (400, 'Visit is closed');
      final result = await repo.syncPendingActions();
      expect((result.synced, result.failed), (0, 1));
      expect(result.error, isA<DioException>());
      expect(repo.saved['a']!.syncStatus, 'REFUSED');

      await repo.syncPendingActions();
      expect(api.updates, hasLength(2));
    });

    test('updates of one visit are sent in order', () async {
      await repo.enqueueOfflineAction(_action('a', 'fv-1', 0));

      // While the first one waits, a newer one waits behind it.
      api.connectionError = connectionErrors['no connection'];
      expect(await repo.sendOrQueue(_action('b', 'fv-1', 1)), isTrue);
      expect(api.updates.map((u) => u['idempotencyKey']), ['a']);

      api.updates.clear();
      expect((await repo.syncPendingActions()).failed, 2);
      expect(api.updates.map((u) => u['idempotencyKey']), ['a']);

      api.updates.clear();
      api.connectionError = null;
      expect(await repo.sendOrQueue(_action('c', 'fv-1', 2)), isFalse);
      expect(api.updates.map((u) => u['idempotencyKey']), ['a', 'b', 'c']);
    });
  });
}
