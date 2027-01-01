import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import '../../shared/widgets/password_field.dart';
import 'auth_repository.dart';

class ChangePasswordScreen extends ConsumerStatefulWidget {
  const ChangePasswordScreen({super.key});

  @override
  ConsumerState<ChangePasswordScreen> createState() =>
      _ChangePasswordScreenState();
}

class _ChangePasswordScreenState extends ConsumerState<ChangePasswordScreen> {
  final _formKey = GlobalKey<FormState>();
  final _currentCtrl = TextEditingController();
  final _newCtrl = TextEditingController();
  final _confirmCtrl = TextEditingController();
  bool _isSubmitting = false;
  String? _error;

  @override
  void dispose() {
    _currentCtrl.dispose();
    _newCtrl.dispose();
    _confirmCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_isSubmitting || !(_formKey.currentState?.validate() ?? false)) return;
    setState(() {
      _isSubmitting = true;
      _error = null;
    });
    try {
      await ref.read(authRepositoryProvider).changePassword(
            currentPassword: _currentCtrl.text,
            newPassword: _newCtrl.text,
          );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Password changed. Other devices were signed out.'),
        ),
      );
      Navigator.of(context).pop();
    } catch (e) {
      if (mounted) setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Change Password')),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Form(
          key: _formKey,
          child: Column(
            children: [
              PasswordField(
                controller: _currentCtrl,
                labelText: 'Current password',
                textInputAction: TextInputAction.next,
                validator: (v) =>
                    (v ?? '').isEmpty ? 'Enter your current password.' : null,
              ),
              const SizedBox(height: 12),
              PasswordField(
                controller: _newCtrl,
                labelText: 'New password (min $minPasswordLength characters)',
                textInputAction: TextInputAction.next,
                validator: (v) {
                  final password = v ?? '';
                  if (password == _currentCtrl.text) {
                    return 'Choose a password you have not used here.';
                  }
                  return passwordLengthError(password);
                },
              ),
              const SizedBox(height: 12),
              PasswordField(
                controller: _confirmCtrl,
                labelText: 'Repeat new password',
                textInputAction: TextInputAction.done,
                validator: (v) =>
                    v != _newCtrl.text ? 'The passwords do not match.' : null,
              ),
              const SizedBox(height: 16),
              if (_error != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: Text(_error!, style: const TextStyle(color: Colors.red)),
                ),
              SizedBox(
                width: double.infinity,
                child: FilledButton(
                  onPressed: _isSubmitting ? null : _submit,
                  child: Text(_isSubmitting ? 'Saving...' : 'Change Password'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
