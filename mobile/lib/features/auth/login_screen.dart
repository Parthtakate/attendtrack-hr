import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import '../../core/network/dio_client.dart';
import '../../core/notifications/fcm_notification_service.dart';
import '../../core/services/device_identity_service.dart';
import '../../core/update/force_update_screen.dart';
import '../dashboard/role_home_screen.dart';
import 'auth_repository.dart';
import 'forgot_reset_password_screen.dart';

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _phoneCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  bool _isLoading = false;
  String? _error;

  static const _currentAppVersion = String.fromEnvironment(
    'APP_VERSION',
    defaultValue: '1.0.0',
  );
  final _deviceIdentity = DeviceIdentityService();

  @override
  void dispose() {
    _phoneCtrl.dispose();
    _passwordCtrl.dispose();
    super.dispose();
  }

  Future<void> _login() async {
    setState(() {
      _isLoading = true;
      _error = null;
    });

    try {
      final deviceId = await _deviceIdentity.getOrCreateDeviceId();
      ref.read(deviceIdProvider.notifier).state = deviceId;
      final user = await ref.read(authRepositoryProvider).login(
            phone: _phoneCtrl.text.trim(),
            password: _passwordCtrl.text,
            deviceId: deviceId,
          );

      // Check force update
      final dio = ref.read(dioClientProvider);
      final versionRes = await dio.get<Map<String, dynamic>>(
        '/config/app-version',
        queryParameters: {'currentVersion': _currentAppVersion},
      );
      final versionData = versionRes.data?['data'] as Map<String, dynamic>? ?? {};
      final updateRequired = versionData['updateRequired'] as bool? ?? false;

      if (!mounted) return;
      if (updateRequired) {
        Navigator.of(context).pushReplacement(
          MaterialPageRoute(
            builder: (_) => ForceUpdateScreen(
              minVersion: versionData['minAndroidVersion'] as String? ?? '1.0.0',
              message: versionData['forceUpdateMessage'] as String? ??
                  'Please update AttendTrack HR.',
              updateUrl: versionData['updateUrl'] as String? ?? '',
            ),
          ),
        );
        return;
      }

      // Initialize FCM (non-blocking if Firebase is not configured)
      try {
        await FcmNotificationService(dio).initialize(
          userRole: user.role,
          onNavigate: (_) {},
        );
      } catch (_) {}

      if (!mounted) return;
      Navigator.of(context).pushReplacement(
        MaterialPageRoute(
          builder: (_) => RoleHomeScreen(user: user, deviceId: deviceId),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('AttendTrack HR')),
      body: Padding(
        padding: const EdgeInsets.all(24),
        child: Center(
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.verified_user, size: 64, color: Color(0xFF1E40AF)),
                const SizedBox(height: 16),
                TextField(
                  controller: _phoneCtrl,
                  keyboardType: TextInputType.phone,
                  decoration: const InputDecoration(
                    labelText: 'Phone Number',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _passwordCtrl,
                  obscureText: true,
                  decoration: const InputDecoration(
                    labelText: 'Password',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 16),
                if (_error != null)
                  Text(_error!, style: const TextStyle(color: Colors.red)),
                const SizedBox(height: 12),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton(
                    onPressed: _isLoading ? null : _login,
                    child: Text(_isLoading ? 'Signing in...' : 'Sign In'),
                  ),
                ),
                TextButton(
                  onPressed: () => Navigator.push(
                    context,
                    MaterialPageRoute(
                      builder: (_) => const ForgotPasswordScreen(),
                    ),
                  ),
                  child: const Text('Forgot Password?'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
