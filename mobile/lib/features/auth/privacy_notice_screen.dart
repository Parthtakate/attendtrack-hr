import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import '../../core/network/dio_client.dart';
import '../../core/privacy_notice.dart';
import '../dashboard/role_home_screen.dart';
import 'auth_repository.dart';
import 'login_screen.dart';

/// The privacy notice. With a [user] it must be accepted before the app opens,
/// and declining signs the user out; without one it is only shown.
class PrivacyNoticeScreen extends ConsumerStatefulWidget {
  const PrivacyNoticeScreen({super.key, this.user, this.deviceId});

  final AuthUser? user;
  final String? deviceId;

  static const declinedMessage = 'You need to accept the notice to use the app.';

  @override
  ConsumerState<PrivacyNoticeScreen> createState() =>
      _PrivacyNoticeScreenState();
}

class _PrivacyNoticeScreenState extends ConsumerState<PrivacyNoticeScreen> {
  String? _companyName;
  bool _isLoading = true;
  bool _isSubmitting = false;

  bool get _asksForConsent => widget.user != null;

  @override
  void initState() {
    super.initState();
    _loadCompanyName();
  }

  Future<void> _loadCompanyName() async {
    try {
      final res = await ref
          .read(dioClientProvider)
          .get<Map<String, dynamic>>('/config/company-profile');
      final data = res.data?['data'] as Map<String, dynamic>? ?? {};
      if (mounted) {
        setState(() => _companyName = data['companyName']?.toString());
      }
    } catch (_) {
      // The notice is shown without the company's name.
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> _accept() async {
    final user = widget.user;
    final deviceId = widget.deviceId;
    if (user == null || deviceId == null || _isSubmitting) return;
    setState(() => _isSubmitting = true);
    try {
      final accepted = await ref
          .read(authRepositoryProvider)
          .acceptPrivacyNotice(user, privacyNoticeVersion);
      if (!mounted) return;
      await RoleHomeScreen.open(context, ref, user: accepted, deviceId: deviceId);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  Future<void> _decline() async {
    final deviceId = widget.deviceId;
    if (deviceId == null || _isSubmitting) return;
    setState(() => _isSubmitting = true);
    await ref.read(authRepositoryProvider).logout(deviceId);
    if (!mounted) return;
    Navigator.of(context).pushAndRemoveUntil(
      MaterialPageRoute(
        builder: (_) =>
            const LoginScreen(message: PrivacyNoticeScreen.declinedMessage),
      ),
      (_) => false,
    );
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: !_asksForConsent,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('Privacy notice'),
          automaticallyImplyLeading: !_asksForConsent,
        ),
        body: _isLoading
            ? const Center(child: CircularProgressIndicator())
            : SingleChildScrollView(
                padding: const EdgeInsets.all(16),
                child: Text(
                  privacyNoticeText(companyName: _companyName),
                  style: const TextStyle(fontSize: 15, height: 1.4),
                ),
              ),
        bottomNavigationBar: _asksForConsent && !_isLoading
            ? SafeArea(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Row(
                    children: [
                      Expanded(
                        child: OutlinedButton(
                          onPressed: _isSubmitting ? null : _decline,
                          child: const Text('Decline'),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: FilledButton(
                          onPressed: _isSubmitting ? null : _accept,
                          child: Text(_isSubmitting ? 'Please wait...' : 'Accept'),
                        ),
                      ),
                    ],
                  ),
                ),
              )
            : null,
      ),
    );
  }
}
