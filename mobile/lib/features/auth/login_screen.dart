import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:package_info_plus/package_info_plus.dart';
import '../../core/network/api_error_mapper.dart';
import '../../core/network/dio_client.dart';
import '../../core/privacy_notice.dart';
import '../../core/services/device_identity_service.dart';
import '../../core/update/force_update_screen.dart';
import '../dashboard/role_home_screen.dart';
import 'auth_repository.dart';
import 'forgot_reset_password_screen.dart';
import 'privacy_notice_screen.dart';

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key, this.message});

  /// Why the user is back here, such as a declined privacy notice.
  final String? message;

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _phoneCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  bool _isLoading = false;
  String? _error;

  final _deviceIdentity = DeviceIdentityService();

  @override
  void dispose() {
    _phoneCtrl.dispose();
    _passwordCtrl.dispose();
    super.dispose();
  }

  /// The installed version, from the package. Null when it cannot be read, so
  /// that nobody is locked out by a broken lookup.
  Future<String?> _installedVersion() async {
    try {
      return (await PackageInfo.fromPlatform()).version;
    } catch (_) {
      return null;
    }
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
      final version = await _installedVersion();
      var updateRequired = false;
      var versionData = <String, dynamic>{};
      if (version != null) {
        final dio = ref.read(dioClientProvider);
        final versionRes = await dio.get<Map<String, dynamic>>(
          '/config/app-version',
          queryParameters: {'currentVersion': version},
        );
        versionData = versionRes.data?['data'] as Map<String, dynamic>? ?? {};
        updateRequired = versionData['updateRequired'] as bool? ?? false;
      }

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

      // Everyone accepts the privacy notice once per version.
      if (user.consentVersion != privacyNoticeVersion) {
        Navigator.of(context).pushReplacement(
          MaterialPageRoute(
            builder: (_) => PrivacyNoticeScreen(user: user, deviceId: deviceId),
          ),
        );
        return;
      }

      await RoleHomeScreen.open(context, ref, user: user, deviceId: deviceId);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final message = widget.message;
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
                if (message != null) ...[
                  Text(message, textAlign: TextAlign.center),
                  const SizedBox(height: 16),
                ],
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
