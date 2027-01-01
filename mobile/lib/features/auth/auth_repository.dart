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

    return user;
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
      } catch (_) {
        // Without the access token the stored refresh token is not used again
        // until the next sign-in replaces it.
      }
    }
  }
}
