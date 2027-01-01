import 'package:attendtrack/features/admin/admin_repository.dart';
import 'package:attendtrack/features/admin/admin_user_management_screen.dart';
import 'package:attendtrack/features/hr/employees_repository.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

class _FakeEmployees extends EmployeesRepository {
  _FakeEmployees() : super(Dio());

  @override
  Future<EmployeePage> listEmployees({
    String? search,
    String? department,
    bool? isActive,
    int page = 1,
    int limit = EmployeesRepository.pageSize,
  }) async =>
      (
        items: [
          {
            'id': 'admin-1',
            'name': 'Admin',
            'role': 'ADMIN',
            'phone': '+910000000000',
            'isActive': true,
          },
          {
            'id': 'emp-1',
            'name': 'Ravi',
            'role': 'EMPLOYEE',
            'phone': '+919999999999',
            'isActive': true,
            'geofenceExempt': false,
          },
        ],
        totalPages: 1,
      );
}

class _FakeAdmin extends AdminRepository {
  _FakeAdmin() : super(Dio());

  final updates = <(String, Map<String, dynamic>)>[];
  final resets = <(String, String)>[];

  @override
  Future<void> updateEmployee(String id, Map<String, dynamic> payload) async =>
      updates.add((id, payload));

  @override
  Future<void> resetPassword({
    required String phone,
    required String newPassword,
  }) async =>
      resets.add((phone, newPassword));
}

void main() {
  late _FakeAdmin admin;

  Future<void> open(WidgetTester tester) async {
    admin = _FakeAdmin();
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          employeesRepositoryProvider.overrideWithValue(_FakeEmployees()),
          adminRepositoryProvider.overrideWithValue(admin),
        ],
        child: const MaterialApp(
          home: AdminUserManagementScreen(currentUserId: 'admin-1'),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> openMenu(WidgetTester tester, String title) async {
    await tester.tap(find.descendant(
      of: find.widgetWithText(Card, title),
      matching: find.byType(PopupMenuButton<String>),
    ));
    await tester.pumpAndSettle();
  }

  Future<void> tap(WidgetTester tester, String text) async {
    await tester.tap(find.text(text));
    await tester.pumpAndSettle();
  }

  testWidgets('the admin cannot deactivate or reset their own account',
      (tester) async {
    await open(tester);
    await openMenu(tester, 'Admin (ADMIN)');
    expect(find.text('Edit Employee'), findsOneWidget);
    expect(find.text('Deactivate'), findsNothing);
    expect(find.text('Activate'), findsNothing);
    expect(find.text('Reset Password'), findsNothing);
    expect(find.text('Change Role'), findsNothing);
  });

  testWidgets('deactivating someone asks first', (tester) async {
    await open(tester);
    await openMenu(tester, 'Ravi (EMPLOYEE)');
    await tap(tester, 'Deactivate');
    expect(
      find.text('Deactivate Ravi? They will be signed out and can no longer check in.'),
      findsOneWidget,
    );

    await tap(tester, 'Cancel');
    expect(admin.updates, isEmpty);

    await openMenu(tester, 'Ravi (EMPLOYEE)');
    await tap(tester, 'Deactivate');
    await tester.tap(find.widgetWithText(FilledButton, 'Deactivate'));
    await tester.pumpAndSettle();
    expect(admin.updates, hasLength(1));
    expect(admin.updates.single.$1, 'emp-1');
    expect(admin.updates.single.$2, {'isActive': false});
    expect(find.text('Employee deactivated.'), findsOneWidget);
  });

  testWidgets('a reset password must be long enough and goes to the phone',
      (tester) async {
    await open(tester);
    await openMenu(tester, 'Ravi (EMPLOYEE)');
    await tap(tester, 'Reset Password');
    expect(find.text('Reset Password (Ravi)'), findsOneWidget);

    await tester.enterText(find.byType(TextFormField), 'short');
    await tap(tester, 'Reset');
    expect(find.text('The password must be at least 10 characters.'), findsOneWidget);
    expect(admin.resets, isEmpty);

    await tester.enterText(find.byType(TextFormField), 'temporary-pass-1');
    await tap(tester, 'Reset');
    expect(admin.resets, [('+919999999999', 'temporary-pass-1')]);
    expect(
      find.text('Password reset. Share the new password with Ravi in person.'),
      findsOneWidget,
    );
  });

  testWidgets('the field staff switch is saved with the employee', (tester) async {
    await open(tester);
    await openMenu(tester, 'Ravi (EMPLOYEE)');
    await tap(tester, 'Edit Employee');
    expect(find.text('Can check in anywhere (field staff)'), findsOneWidget);

    await tester.tap(find.byType(Switch));
    await tester.pumpAndSettle();
    await tap(tester, 'Save');

    expect(admin.updates, hasLength(1));
    final (id, payload) = admin.updates.single;
    expect(id, 'emp-1');
    expect(payload['geofenceExempt'], isTrue);
    expect(payload['name'], 'Ravi');
  });

  testWidgets('a new user needs a 10 character password', (tester) async {
    await open(tester);
    await tester.tap(find.text('Create User'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, 'Name'), 'Asha');
    await tester.enterText(find.widgetWithText(TextField, 'Phone'), '+918888888888');
    await tester.enterText(find.byType(TextFormField), 'short');
    await tap(tester, 'Create');
    expect(find.text('The password must be at least 10 characters.'), findsOneWidget);
  });
}
