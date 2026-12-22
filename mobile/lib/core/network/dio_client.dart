import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

final secureStorageProvider = Provider<FlutterSecureStorage>(
  (_) => const FlutterSecureStorage(),
);

final accessTokenProvider = StateProvider<String?>((_) => null);
final deviceIdProvider = StateProvider<String>((_) => 'android-device-001');

final dioClientProvider = Provider<Dio>((ref) {
  final dio = Dio(
    BaseOptions(
      baseUrl: const String.fromEnvironment(
        'API_BASE_URL',
        defaultValue: 'http://10.0.2.2:3000/api/v1',
      ),
      connectTimeout: const Duration(seconds: 15),
      receiveTimeout: const Duration(seconds: 15),
      headers: {'Content-Type': 'application/json'},
    ),
  );

  dio.interceptors.add(
    InterceptorsWrapper(
      onRequest: (options, handler) {
        final token = ref.read(accessTokenProvider);
        if (token != null) {
          options.headers['Authorization'] = 'Bearer $token';
        }
        handler.next(options);
      },
      onError: (error, handler) async {
        final req = error.requestOptions;
        if (error.response?.statusCode == 401 &&
            req.extra['retried'] != true &&
            !req.path.contains('/auth/login') &&
            !req.path.contains('/auth/refresh')) {
          final storage = ref.read(secureStorageProvider);
          final refreshToken = await storage.read(key: 'refreshToken');
          if (refreshToken != null && refreshToken.isNotEmpty) {
            try {
              final refreshRes = await dio.post<Map<String, dynamic>>(
                '/auth/refresh',
                data: {
                  'refreshToken': refreshToken,
                  'deviceId': ref.read(deviceIdProvider),
                },
              );
              final data =
                  refreshRes.data?['data'] as Map<String, dynamic>? ?? {};
              final newAccess = data['accessToken'] as String?;
              final newRefresh = data['refreshToken'] as String?;
              if (newAccess != null && newRefresh != null) {
                ref.read(accessTokenProvider.notifier).state = newAccess;
                await storage.write(key: 'refreshToken', value: newRefresh);
                req.headers['Authorization'] = 'Bearer $newAccess';
                req.extra['retried'] = true;
                final retryRes = await dio.fetch<dynamic>(req);
                return handler.resolve(retryRes);
              }
            } catch (_) {
              await storage.delete(key: 'refreshToken');
              ref.read(accessTokenProvider.notifier).state = null;
            }
          }
        }
        handler.next(error);
      },
    ),
  );

  return dio;
});
