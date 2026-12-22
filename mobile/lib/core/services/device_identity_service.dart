import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:uuid/uuid.dart';

class DeviceIdentityService {
  DeviceIdentityService({FlutterSecureStorage? storage})
      : _storage = storage ?? const FlutterSecureStorage();

  static const _key = 'attendtrack_device_uuid';
  final FlutterSecureStorage _storage;

  Future<String> getOrCreateDeviceId() async {
    try {
      final existing = await _storage.read(key: _key);
      if (existing != null && existing.trim().isNotEmpty) {
        return existing.trim();
      }
    } catch (_) {
      // Fall through to regenerate if storage read fails
    }

    final generated = const Uuid().v4();
    await _storage.write(key: _key, value: generated);
    return generated;
  }
}
