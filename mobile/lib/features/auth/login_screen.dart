import 'package:dio/dio.dart';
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
  const LoginScreen({super.key, this.message, this.restoreSession = false});

  /// Why the user is back here, such as a declined privacy notice.
  final String? message;

  /// Skips the form when someone is still signed in. Only for the app start.
  final bool restoreSession;

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _phoneCtrl = TextEditingController();
  final _passwordCtrl = TextEditingController();
  bool _isLoading = false;
  String? _error;

  late bool _isRestoring = widget.restoreSession;

  final _deviceIdentity = DeviceIdentityService();

  @override
  void initState() {
    super.initState();
    if (_isRestoring) _restore();
  }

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

  Future<void> _restore() async {
    try {
      final user = await ref.read(authRepositoryProvider).savedUser();
      if (user == null) return;
      final deviceId = await _deviceIdentity.getOrCreateDeviceId();
      ref.read(deviceIdProvider.notifier).state = deviceId;
      try {
        await _enter(user, deviceId);
      } on DioException catch (e) {
        if (!mounted) return;
        if (e.response?.statusCode == 401) {
          _error = 'Your session has ended. Please sign in again.';
          return;
        }
        // Offline or the server is down: that is no reason to ask for a
        // password. The session is renewed once the server answers.
        await RoleHomeScreen.open(context, ref, user: user, deviceId: deviceId);
      }
    } catch (_) {
      // The form is shown, so the person can sign in.
    } finally {
      if (mounted) setState(() => _isRestoring = false);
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
      await _enter(user, deviceId);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  /// Opens the right screen for someone who is signed in.
  Future<void> _enter(AuthUser signedIn, String deviceId) async {
    // At app start there is no access token yet, so this request also renews
    // the session. It must come first: a sleeping server needs up to a minute,
    // and a refresh token is lost when its own request times out.
    final version = await _installedVersion();
    final versionRes = await ref.read(dioClientProvider).get<Map<String, dynamic>>(
          '/config/app-version',
          queryParameters: {if (version != null) 'currentVersion': version},
          options: Options(receiveTimeout: const Duration(seconds: 60)),
        );
    final versionData = versionRes.data?['data'] as Map<String, dynamic>? ?? {};
    final updateRequired =
        version != null && (versionData['updateRequired'] as bool? ?? false);
    final user = await ref.read(authRepositoryProvider).withCurrentRole(signedIn);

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
  }

  @override
  Widget build(BuildContext context) {
    if (_isRestoring) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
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
