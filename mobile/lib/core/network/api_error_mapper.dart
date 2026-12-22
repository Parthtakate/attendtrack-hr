import 'dart:io';
import 'package:dio/dio.dart';

class ApiErrorMapper {
  static String toFriendlyMessage(Object error) {
    if (error is DioException) {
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
      if (data is Map) {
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
      }

      if (status == 401) {
        return 'Your session has expired. Please log in again.';
      }
      if (status == 403) {
        return "You don't have permission to perform this action.";
      }
      if (status == 404) {
        return 'Account not found. Please check your details.';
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
}
