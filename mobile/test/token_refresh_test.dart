import 'dart:convert';
import 'dart:typed_data';

import 'package:attendtrack/core/network/dio_client.dart';
import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';

/// Fake API whose refresh tokens work once, like the real one.
class _FakeApi implements HttpClientAdapter {
  int refreshCalls = 0;
  int generation = 1;
  bool failAfterRefresh = false;
  DioExceptionType? refreshFailure;
  int? refreshStatus;
  void Function()? onRefresh;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    await Future<void>.delayed(const Duration(milliseconds: 5));
    if (options.path.contains('/auth/refresh')) {
      refreshCalls++;
      onRefresh?.call();
      if (refreshFailure != null) {
        throw DioException(requestOptions: options, type: refreshFailure!);
      }
      if (refreshStatus != null) return _json(refreshStatus!, {});
      final sent = (options.data as Map)['refreshToken'];
      if (sent != 'refresh-$generation') return _json(401, {});
      generation++;
      return _json(201, {
        'data': {
          'accessToken': 'access-$generation',
          'refreshToken': 'refresh-$generation',
        },
      });
    }
    final valid = generation > 1 &&
        options.headers['Authorization'] == 'Bearer access-$generation';
    if (!valid) return _json(401, {});
    return failAfterRefresh ? _json(500, {}) : _json(200, {'ok': true});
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

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late _FakeApi api;
  late ProviderContainer container;
  late Dio dio;

  void start({String refreshToken = 'refresh-1'}) {
    FlutterSecureStorage.setMockInitialValues({'refreshToken': refreshToken});
    api = _FakeApi();
    container = ProviderContainer();
    addTearDown(container.dispose);
    container.read(accessTokenProvider.notifier).state = 'access-1';
    dio = container.read(dioClientProvider)..httpClientAdapter = api;
  }

  Future<String?> storedToken() =>
      container.read(secureStorageProvider).read(key: 'refreshToken');

  test('requests that expire together share one refresh', () async {
    start();
    final responses = await Future.wait([
      for (var i = 0; i < 4; i++) dio.get<dynamic>('/item/$i'),
    ]);

    expect(responses.map((r) => r.statusCode), everyElement(200));
    expect(api.refreshCalls, 1);
    expect(await storedToken(), 'refresh-2');
    expect(container.read(accessTokenProvider), 'access-2');
  });

  test('a selfie upload is sent again after the refresh', () async {
    start();
    final response = await dio.post<dynamic>(
      '/attendance/check-in',
      data: FormData.fromMap({
        'lat': 12.97,
        'selfie': MultipartFile.fromBytes([1, 2, 3], filename: 'checkin.webp'),
      }),
    );

    expect(response.statusCode, 200);
    expect(api.refreshCalls, 1);
  });

  test('a token replaced by location tracking does not end the session', () async {
    start();
    api.onRefresh = () {
      // Tracking renews first, while this refresh is on its way.
      api.onRefresh = null;
      api.generation = 2;
      FlutterSecureStorage.setMockInitialValues({'refreshToken': 'refresh-2'});
    };
    final response = await dio.get<dynamic>('/item');

    expect(response.statusCode, 200);
    expect(await storedToken(), 'refresh-3');
    expect(container.read(accessTokenProvider), 'access-3');
  });

  test('a rejected refresh clears the session', () async {
    start(refreshToken: 'already-used');

    await expectLater(dio.get<dynamic>('/item'), throwsA(isA<DioException>()));
    expect(await storedToken(), isNull);
    expect(container.read(accessTokenProvider), isNull);
  });

  for (final failure in [
    DioExceptionType.connectionError,
    DioExceptionType.connectionTimeout,
    DioExceptionType.receiveTimeout,
  ]) {
    test('a refresh that fails with ${failure.name} keeps the session', () async {
      start();
      api.refreshFailure = failure;

      final results = await Future.wait([
        for (var i = 0; i < 3; i++)
          dio.get<dynamic>('/item/$i').then<Object>((r) => r, onError: (e) => e),
      ]);
      expect(
        results,
        everyElement(
          isA<DioException>().having((e) => e.type, 'type', failure),
        ),
      );
      expect(await storedToken(), 'refresh-1');
      expect(container.read(accessTokenProvider), 'access-1');

      // Connection is back: the same session carries on.
      api.refreshFailure = null;
      expect((await dio.get<dynamic>('/item')).statusCode, 200);
      expect(await storedToken(), 'refresh-2');
    });
  }

  for (final status in [429, 503]) {
    test('a refresh answered with $status keeps the session', () async {
      start();
      api.refreshStatus = status;

      await expectLater(
        dio.get<dynamic>('/item'),
        throwsA(isA<DioException>()
            .having((e) => e.response?.statusCode, 'status', status)),
      );
      expect(await storedToken(), 'refresh-1');
    });
  }

  test('a server error after refreshing does not sign the user out', () async {
    start();
    api.failAfterRefresh = true;

    await expectLater(
      dio.get<dynamic>('/item'),
      throwsA(isA<DioException>()
          .having((e) => e.response?.statusCode, 'status', 500)),
    );
    expect(await storedToken(), 'refresh-2');
  });
}
