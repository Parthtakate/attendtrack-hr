import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

bool isVersionOutdated(String currentVersion, String minVersion) {
  final c = currentVersion.split('.').map((e) => int.tryParse(e) ?? 0).toList();
  final m = minVersion.split('.').map((e) => int.tryParse(e) ?? 0).toList();
  for (var i = 0; i < 3; i++) {
    final cv = i < c.length ? c[i] : 0;
    final mv = i < m.length ? m[i] : 0;
    if (cv < mv) return true;
    if (cv > mv) return false;
  }
  return false;
}

class ForceUpdateScreen extends StatelessWidget {
  const ForceUpdateScreen({
    super.key,
    required this.minVersion,
    required this.message,
    required this.updateUrl,
  });

  final String minVersion;
  final String message;

  /// Where the new version is; may be empty when the admin has not set one.
  final String updateUrl;

  static const askAdminMessage = 'Ask your administrator for the new version.';

  Future<void> _openUpdate(BuildContext context) async {
    try {
      final opened = await launchUrl(
        Uri.parse(updateUrl.trim()),
        mode: LaunchMode.externalApplication,
      );
      if (!opened) throw StateError('No app opened the address.');
    } catch (_) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('The update page could not be opened. $askAdminMessage'),
          ),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final hasUrl = updateUrl.trim().isNotEmpty;
    return PopScope(
      canPop: false,
      child: Scaffold(
        body: Padding(
          padding: const EdgeInsets.all(24),
          child: Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.system_update, size: 64, color: Colors.blue),
                const SizedBox(height: 16),
                const Text(
                  'Update Required',
                  style: TextStyle(fontSize: 22, fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 8),
                Text(
                  message,
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 8),
                Text(
                  'Minimum required version: $minVersion',
                  style: const TextStyle(color: Colors.grey),
                ),
                const SizedBox(height: 24),
                if (hasUrl)
                  FilledButton.icon(
                    onPressed: () => _openUpdate(context),
                    icon: const Icon(Icons.download),
                    label: const Text('Update Now'),
                  )
                else
                  const Text(
                    askAdminMessage,
                    textAlign: TextAlign.center,
                    style: TextStyle(fontWeight: FontWeight.w600),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
