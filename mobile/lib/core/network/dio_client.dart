import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// The emulator's address, used when no `API_BASE_URL` is given at build time.
const defaultApiBaseUrl = 'http://10.0.2.2:3000/api/v1';

/// Where the API is. Set with `--dart-define=API_BASE_URL=https://...`.
const apiBaseUrl = String.fromEnvironment(
  'API_BASE_URL',
  defaultValue: defaultApiBaseUrl,
);

/// A release build must point at a real server over HTTPS; the default address
/// only works in an emulator, and a plain-HTTP address would send passwords in
/// the clear.
bool isUsableReleaseServerAddress(String baseUrl) =>
    baseUrl != defaultApiBaseUrl && baseUrl.startsWith('https://');

final secureStorageProvider = Provider<FlutterSecureStorage>(
  (_) => const FlutterSecureStorage(),
);

final accessTokenProvider = StateProvider<String?>((_) => null);
final deviceIdProvider = StateProvider<String>((_) => 'android-device-001');

final dioClientProvider = Provider<Dio>((ref) {
  final dio = Dio(
    BaseOptions(
      baseUrl: apiBaseUrl,
      connectTimeout: const Duration(seconds: 15),
      receiveTimeout: const Duration(seconds: 15),
      headers: {'Content-Type': 'application/json'},
    ),
  );

  // Refresh tokens work once, so requests that expire together share one refresh.
  Future<String?>? refreshInFlight;

  Future<String?> refreshAccessToken() async {
    final storage = ref.read(secureStorageProvider);
    final refreshToken = await storage.read(key: 'refreshToken');
    if (refreshToken == null || refreshToken.isEmpty) return null;
    try {
      final refreshRes = await dio.post<Map<String, dynamic>>(
        '/auth/refresh',
        data: {
          'refreshToken': refreshToken,
          'deviceId': ref.read(deviceIdProvider),
        },
      );
      final data = refreshRes.data?['data'] as Map<String, dynamic>? ?? {};
      final newAccess = data['accessToken'] as String?;
      final newRefresh = data['refreshToken'] as String?;
      if (newAccess == null || newRefresh == null) return null;
      await storage.write(key: 'refreshToken', value: newRefresh);
      ref.read(accessTokenProvider.notifier).state = newAccess;
      return newAccess;
    } on DioException catch (refreshError) {
      // Only a rejected token ends the session. If the server could not be
      // reached or failed, keep it so the next request can refresh again.
      final status = refreshError.response?.statusCode;
      if (status != 401 && status != 403) rethrow;
      // Location tracking shares this token and may have just replaced it.
      final latest = await storage.read(key: 'refreshToken');
      if (latest != null && latest != refreshToken) return refreshAccessToken();
      await storage.delete(key: 'refreshToken');
      ref.read(accessTokenProvider.notifier).state = null;
      return null;
    }
  }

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
          // Another request may already have refreshed while this one was waiting.
          final current = ref.read(accessTokenProvider);
          final alreadyRefreshed = current != null &&
              req.headers['Authorization'] != 'Bearer $current';
          final String? newAccess;
          try {
            newAccess = alreadyRefreshed
                ? current
                : await (refreshInFlight ??= refreshAccessToken()
                    .whenComplete(() => refreshInFlight = null));
          } on DioException catch (refreshError) {
            return handler.next(refreshError);
          }
          if (newAccess != null) {
            req.headers['Authorization'] = 'Bearer $newAccess';
            req.extra['retried'] = true;
            // An upload can only be sent once, so send a copy.
            final data = req.data;
            if (data is FormData) req.data = data.clone();
            try {
              return handler.resolve(await dio.fetch<dynamic>(req));
            } on DioException catch (retryError) {
              return handler.next(retryError);
            }
          }
        }
        handler.next(error);
      },
    ),
  );

  return dio;
});
