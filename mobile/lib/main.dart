import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'core/network/dio_client.dart';
import 'core/services/foreground_location_service.dart';
import 'features/auth/login_screen.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  ForegroundLocationService.init();
  runApp(const ProviderScope(child: AttendTrackApp()));
}

class AttendTrackApp extends StatelessWidget {
  const AttendTrackApp({super.key});

  @override
  Widget build(BuildContext context) {
    // A release build without a proper server address cannot be used at all,
    // so it says so instead of failing at every request.
    final hasServer =
        !kReleaseMode || isUsableReleaseServerAddress(apiBaseUrl);
    return MaterialApp(
      title: 'AttendTrack HR',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF1E40AF)),
        useMaterial3: true,
      ),
      home: hasServer
          ? const LoginScreen(restoreSession: true)
          : const MissingServerScreen(),
    );
  }
}

/// Shown instead of the login screen when the build has no usable server address.
class MissingServerScreen extends StatelessWidget {
  const MissingServerScreen({super.key});

  static const message =
      'This build has no server address. '
      'Ask your administrator for a correct build.';

  @override
  Widget build(BuildContext context) {
    return const Scaffold(
      body: Padding(
        padding: EdgeInsets.all(24),
        child: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.cloud_off, size: 64, color: Colors.grey),
              SizedBox(height: 16),
              Text(
                message,
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 16),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
