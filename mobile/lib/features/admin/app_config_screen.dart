import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import '../../core/network/dio_client.dart';
import 'office_locations_screen.dart';

class AppConfigScreen extends ConsumerStatefulWidget {
  const AppConfigScreen({super.key, this.currentUserRole});

  final String? currentUserRole;

  @override
  ConsumerState<AppConfigScreen> createState() => _AppConfigScreenState();
}

class _AppConfigScreenState extends ConsumerState<AppConfigScreen> {
  final _versionCtrl = TextEditingController();
  final _messageCtrl = TextEditingController();
  bool _isLoading = true;
  bool _isSaving = false;
  String? _status;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _isLoading = true);
    try {
      final res = await ref
          .read(dioClientProvider)
          .get<Map<String, dynamic>>('/config/app-version');
      final data = res.data?['data'] as Map<String, dynamic>? ?? {};
      _versionCtrl.text = data['minAndroidVersion'] as String? ?? '1.0.0';
      _messageCtrl.text = data['forceUpdateMessage'] as String? ?? '';
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> _save() async {
    final ver = _versionCtrl.text.trim();
    if (!RegExp(r'^\d+\.\d+\.\d+$').hasMatch(ver)) {
      setState(() => _status = 'Invalid version format. Use X.Y.Z (e.g. 1.2.0).');
      return;
    }
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Confirm Force-Update Config'),
        content: Text(
          'Set minimum Android version to $ver? Users below this version will be prompted to update.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Save'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;

    setState(() {
      _isSaving = true;
      _status = null;
    });
    try {
      await ref.read(dioClientProvider).patch<void>(
        '/config/app-version',
        data: {
          'minAndroidVersion': ver,
          'forceUpdateMessage': _messageCtrl.text.trim(),
        },
      );
      if (mounted) setState(() => _status = 'Configuration updated.');
    } catch (e) {
      if (mounted) setState(() => _status = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isSaving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Force-Update Config')),
      body: _isLoading
          ? const Center(child: CircularProgressIndicator())
          : Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                children: [
                  TextField(
                    controller: _versionCtrl,
                    decoration: const InputDecoration(
                      labelText: 'Min Android Version (e.g. 1.2.0)',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _messageCtrl,
                    minLines: 3,
                    maxLines: 6,
                    decoration: const InputDecoration(
                      labelText: 'Force Update Message',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 16),
                  if (_status != null) Text(_status!),
                  const SizedBox(height: 12),
                  SizedBox(
                    width: double.infinity,
                    child: FilledButton(
                      onPressed: _isSaving ? null : _save,
                      child: Text(_isSaving ? 'Saving...' : 'Save Config'),
                    ),
                  ),
                  const SizedBox(height: 16),
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      icon: const Icon(Icons.location_on_outlined),
                      label: const Text('Manage Office Locations'),
                      onPressed: () => Navigator.push(
                        context,
                        MaterialPageRoute(
                          builder: (_) => OfficeLocationsScreen(
                            currentUserRole: widget.currentUserRole,
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
    );
  }
}
