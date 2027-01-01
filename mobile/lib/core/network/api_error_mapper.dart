import 'dart:io';
import 'package:dio/dio.dart';

class ApiErrorMapper {
  /// The API's own name for an error, for screens that react to a certain one.
  static String? codeOf(Object error) {
    final data = error is DioException ? error.response?.data : null;
    return data is Map && data['error'] is Map
        ? data['error']['code']?.toString()
        : null;
  }

  static String toFriendlyMessage(Object error) {
    if (error is DioException) {
      // Checked first: dio also reports some dropped connections as connectionError.
      if (error.error is HttpException) {
        return 'Service temporarily unavailable. Please try again.';
      }
      if (error.type == DioExceptionType.connectionError ||
          error.error is SocketException) {
        return 'No internet connection. Please check your network.';
      }
      if (error.type == DioExceptionType.connectionTimeout ||
          error.type == DioExceptionType.receiveTimeout ||
          error.type == DioExceptionType.sendTimeout) {
        return 'Service temporarily unavailable. Please try again.';
      }

      final status = error.response?.statusCode;
      final data = error.response?.data;
      String? code;
      String? reason;
      if (data is Map) {
        reason = data['error'] is Map ? data['error']['message']?.toString() : null;
        code = (data['code'] ?? (data['error'] is Map ? data['error']['code'] : null))
            ?.toString();
      }

      switch (code) {
        case 'INVALID_PASSWORD':
          return 'Incorrect password. Please try again.';
        case 'ACCOUNT_NOT_FOUND':
          return 'Account not found. Please check your details.';
        case 'DEVICE_NOT_AUTHORIZED':
          return 'This device is not authorized. Contact your administrator.';
        case 'ACCOUNT_INACTIVE':
          return 'Your account is inactive. Please contact HR.';
        case 'PAYROLL_FINALIZED_IMMUTABLE':
          return 'This payroll is already finalized and cannot be changed.';
        case 'CURRENT_PASSWORD_WRONG':
          return 'The current password is wrong.';
        case 'SELF_DEACTIVATE':
          return 'You cannot deactivate your own account.';
      }

      if (status == 401) {
        return 'Your session has expired. Please log in again.';
      }
      if (status == 403) {
        // Attendance sends these two without a code.
        if (reason == 'Device binding mismatch') {
          return 'This device is not authorized. Contact your administrator.';
        }
        if (reason == 'Account is inactive') {
          return 'Your account is inactive. Please contact HR.';
        }
        return "You don't have permission to perform this action.";
      }
      if (status == 400 || status == 404 || status == 409 || status == 413) {
        if (reason != null && _isReadable(reason)) {
          final text = reason.replaceAll('_', ' ');
          return text.endsWith('.') ? text : '$text.';
        }
        return status == 404
            ? 'This item could not be found.'
            : 'This request was not accepted. Please check the details.';
      }
      if (status == 429) {
        return 'Too many attempts. Please try again later.';
      }
      if (status != null && status >= 500) {
        return 'Service temporarily unavailable. Please try again.';
      }
    }

    return 'Something went wrong. Please try again.';
  }

  /// True when no answer came back, so sending the request again can still work.
  static bool isConnectionFailure(Object error) =>
      error is DioException &&
      error.response == null &&
      (error.type == DioExceptionType.connectionError ||
          error.type == DioExceptionType.connectionTimeout ||
          error.type == DioExceptionType.sendTimeout ||
          error.type == DioExceptionType.receiveTimeout ||
          error.error is IOException);

  /// True when the API refused the request itself, so sending it again cannot
  /// work. An expired session (401), 408 and 429 can still succeed later.
  static bool isRefusal(Object error) {
    final status = error is DioException ? error.response?.statusCode : null;
    return status != null &&
        status >= 400 &&
        status < 500 &&
        !const {401, 408, 429}.contains(status);
  }

  /// The API's own reasons are plain sentences ("Shift code already exists").
  /// Validation and routing errors name fields or paths, so they are not shown.
  static bool _isReadable(String reason) =>
      RegExp(r'^[A-Z]').hasMatch(reason) &&
      !RegExp(r'[a-z][A-Z]|/').hasMatch(reason);
}
