import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/dio_client.dart';

final authRepositoryProvider = Provider<AuthRepository>((ref) {
  return AuthRepository(ref);
});

class AuthUser {
  AuthUser({
    required this.id,
    required this.name,
    required this.phone,
    required this.role,
    this.employeeCode,
    this.department,
  });

  factory AuthUser.fromJson(Map<String, dynamic> json) {
    return AuthUser(
      id: json['id'] as String,
      name: json['name'] as String,
      phone: json['phone'] as String,
      role: json['role'] as String,
      employeeCode: json['employeeCode'] as String?,
      department: json['department'] as String?,
    );
  }

  final String id;
  final String name;
  final String phone;
  final String role;
  final String? employeeCode;
  final String? department;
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

  Future<void> logout(String deviceId) async {
    final dio = _ref.read(dioClientProvider);
    try {
      await dio.post<void>('/auth/logout', data: {'deviceId': deviceId});
    } finally {
      _ref.read(accessTokenProvider.notifier).state = null;
      _ref.read(currentUserProvider.notifier).state = null;
      await _ref.read(secureStorageProvider).delete(key: 'refreshToken');
    }
  }
}
