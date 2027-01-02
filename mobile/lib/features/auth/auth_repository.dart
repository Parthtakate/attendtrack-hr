import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/dio_client.dart';
import '../../core/services/foreground_location_service.dart';

final authRepositoryProvider = Provider<AuthRepository>((ref) {
  return AuthRepository(ref);
});

/// New passwords must be this long. Signing in accepts older, shorter ones.
const minPasswordLength = 10;

/// Null when [password] is long enough, else what to tell the user.
String? passwordLengthError(String password) => password.length < minPasswordLength
    ? 'The password must be at least $minPasswordLength characters.'
    : null;

class AuthUser {
  AuthUser({
    required this.id,
    required this.name,
    required this.phone,
    required this.role,
    this.employeeCode,
    this.department,
    this.consentVersion,
    this.consentAcceptedAt,
    this.geofenceExempt = false,
  });

  factory AuthUser.fromJson(Map<String, dynamic> json) {
    return AuthUser(
      id: json['id'] as String,
      name: json['name'] as String,
      phone: json['phone'] as String,
      role: json['role'] as String,
      employeeCode: json['employeeCode'] as String?,
      department: json['department'] as String?,
      consentVersion: json['consentVersion'] as String?,
      consentAcceptedAt: json['consentAcceptedAt'] as String?,
      geofenceExempt: json['geofenceExempt'] as bool? ?? false,
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'phone': phone,
        'role': role,
        'employeeCode': employeeCode,
        'department': department,
        'consentVersion': consentVersion,
        'consentAcceptedAt': consentAcceptedAt,
        'geofenceExempt': geofenceExempt,
      };

  final String id;
  final String name;
  final String phone;
  final String role;
  final String? employeeCode;
  final String? department;

  /// The privacy notice version this user accepted, if any.
  final String? consentVersion;
  final String? consentAcceptedAt;

  /// Field staff may check in away from the office locations.
  final bool geofenceExempt;

  AuthUser withConsent(String version, String? acceptedAt) => AuthUser(
        id: id,
        name: name,
        phone: phone,
        role: role,
        employeeCode: employeeCode,
        department: department,
        consentVersion: version,
        consentAcceptedAt: acceptedAt,
        geofenceExempt: geofenceExempt,
      );
}

final currentUserProvider = StateProvider<AuthUser?>((_) => null);

class AuthRepository {
  AuthRepository(this._ref);

  static const _userKey = 'signedInUser';

  final Ref _ref;

  Future<AuthUser> login({
    required String phone,
    required String password,
    required String deviceId,
  }) async {
    final dio = _ref.read(dioClientProvider);
    final res = await dio.post<Map<String, dynamic>>(
      '/auth/login',
      data: {'phone': phone, 'password': password, 'deviceId': deviceId},
    );
    final data = res.data?['data'] as Map<String, dynamic>? ?? {};
    final accessToken = data['accessToken'] as String;
    final refreshToken = data['refreshToken'] as String;
    final user = AuthUser.fromJson(data['user'] as Map<String, dynamic>);

    _ref.read(accessTokenProvider.notifier).state = accessToken;
    _ref.read(currentUserProvider.notifier).state = user;
    await _ref
        .read(secureStorageProvider)
        .write(key: 'refreshToken', value: refreshToken);
    await _saveUser(user);

    return user;
  }

  Future<void> _saveUser(AuthUser user) => _ref
      .read(secureStorageProvider)
      .write(key: _userKey, value: jsonEncode(user.toJson()));

  /// Who was signed in when the app was last closed. Null when nobody was.
  Future<AuthUser?> savedUser() async {
    try {
      final storage = _ref.read(secureStorageProvider);
      final token = await storage.read(key: 'refreshToken');
      final saved = await storage.read(key: _userKey);
      if (token == null || token.isEmpty || saved == null) return null;
      final user = AuthUser.fromJson(jsonDecode(saved) as Map<String, dynamic>);
      _ref.read(currentUserProvider.notifier).state = user;
      return user;
    } catch (_) {
      return null;
    }
  }

  /// [user] with the role from the access token: an admin can change it while
  /// the person stays signed in.
  Future<AuthUser> withCurrentRole(AuthUser user) async {
    final parts = _ref.read(accessTokenProvider)?.split('.') ?? const [];
    if (parts.length != 3) return user;
    final claims = jsonDecode(
      utf8.decode(base64Url.decode(base64Url.normalize(parts[1]))),
    ) as Map<String, dynamic>;
    final role = claims['role'] as String?;
    if (role == null || role == user.role) return user;
    final updated = AuthUser.fromJson({...user.toJson(), 'role': role});
    _ref.read(currentUserProvider.notifier).state = updated;
    await _saveUser(updated);
    return updated;
  }

  /// Other devices are signed out by the server; this one stays signed in.
  Future<void> changePassword({
    required String currentPassword,
    required String newPassword,
  }) async {
    await _ref.read(dioClientProvider).post<void>(
      '/auth/change-password',
      data: {'currentPassword': currentPassword, 'newPassword': newPassword},
    );
  }

  /// Records that the signed-in user accepted the privacy notice.
  Future<AuthUser> acceptPrivacyNotice(AuthUser user, String version) async {
    final res = await _ref.read(dioClientProvider).post<Map<String, dynamic>>(
      '/auth/consent',
      data: {'version': version},
    );
    final data = res.data?['data'] as Map<String, dynamic>? ?? {};
    final accepted = user.withConsent(
      data['consentVersion'] as String? ?? version,
      data['consentAcceptedAt'] as String?,
    );
    _ref.read(currentUserProvider.notifier).state = accepted;
    await _saveUser(accepted);
    return accepted;
  }

  /// Signs this device out, also offline or when the session is already over.
  Future<void> logout(String deviceId) async {
    // Location tracking must not go on for someone who is signed out.
    try {
      await ForegroundLocationService.stop();
    } catch (_) {
      // Tracking ends by itself at the end of the shift.
    }
    try {
      await _ref
          .read(dioClientProvider)
          .post<void>('/auth/logout', data: {'deviceId': deviceId});
    } catch (_) {
      // The server could not be told, but this device forgets the session anyway.
    } finally {
      _ref.read(accessTokenProvider.notifier).state = null;
      _ref.read(currentUserProvider.notifier).state = null;
      try {
        await _ref.read(secureStorageProvider).delete(key: 'refreshToken');
        await _ref.read(secureStorageProvider).delete(key: _userKey);
      } catch (_) {
        // The server has ended the session, unless it could not be told either.
      }
    }
  }
}
