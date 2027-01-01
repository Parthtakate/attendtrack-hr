import 'dart:io';

import 'package:attendtrack/core/network/api_error_mapper.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final request = RequestOptions(path: '/payroll/1/payslip');
  String map(Object error) => ApiErrorMapper.toFriendlyMessage(error);
  DioException response(
    int status, {
    String code = 'HTTP_ERROR',
    String message = 'phone must be a string',
  }) =>
      DioException(
        requestOptions: request,
        type: DioExceptionType.badResponse,
        response: Response<dynamic>(
          requestOptions: request,
          statusCode: status,
          data: {
            'success': false,
            'error': {'code': code, 'message': message},
          },
        ),
      );

  test('a dropped connection is told apart from having no connection', () {
    for (final dropped in [
      DioException(
        requestOptions: request,
        error: const HttpException('Connection reset by peer'),
      ),
      DioException.connectionError(
        requestOptions: request,
        reason: 'closed',
        error: const HttpException(
          'Connection closed before full header was received',
        ),
      ),
    ]) {
      expect(map(dropped), 'Service temporarily unavailable. Please try again.');
    }
    expect(
      map(DioException(
        requestOptions: request,
        type: DioExceptionType.connectionError,
      )),
      'No internet connection. Please check your network.',
    );
  });

  test('a missing item is not reported as a missing account', () {
    expect(
      map(response(404, message: 'Payslip not found')),
      'Payslip not found.',
    );
    expect(
      map(response(404, message: 'Cannot GET /api/v1/nothing')),
      'This item could not be found.',
    );
    expect(
      map(response(401, code: 'ACCOUNT_NOT_FOUND')),
      'Account not found. Please check your details.',
    );
  });

  test('a refused request says why', () {
    expect(
      map(response(409, message: 'Shift code already exists')),
      'Shift code already exists.',
    );
    expect(
      map(response(400, message: 'Selected month has no working days')),
      'Selected month has no working days.',
    );
    expect(
      map(response(
        400,
        message: 'Cannot transition field visit from COMPLETED to IN_PROGRESS',
      )),
      'Cannot transition field visit from COMPLETED to IN PROGRESS.',
    );
    expect(map(response(413, message: 'File too large')), 'File too large.');
    expect(
      map(response(
        409,
        code: 'PAYROLL_FINALIZED_IMMUTABLE',
        message: 'Finalized payroll batch is immutable',
      )),
      'This payroll is already finalized and cannot be changed.',
    );
    expect(
      map(response(403, message: 'Device binding mismatch')),
      'This device is not authorized. Contact your administrator.',
    );
  });

  test('validation details stay hidden', () {
    for (final message in [
      'phone must be a string, property x should not exist',
      'Invalid startDate or endDate',
    ]) {
      expect(
        map(response(400, message: message)),
        'This request was not accepted. Please check the details.',
      );
    }
  });

  test('never shows technical text', () {
    final errors = <Object>[
      for (final type in DioExceptionType.values)
        DioException(requestOptions: request, type: type),
      for (final status in [400, 401, 403, 404, 409, 429, 500, 503])
        response(status),
      const FormatException('bad json'),
      StateError('bad state'),
    ];
    for (final error in errors) {
      expect(
        map(error),
        isNot(matches(RegExp(r'Exception|Error|null|http|phone must'))),
      );
    }
  });
}
