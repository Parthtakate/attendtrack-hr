import 'package:flutter/material.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:geolocator/geolocator.dart';
import '../../core/services/foreground_location_service.dart';

class LocationTrackingStatusScreen extends StatefulWidget {
  const LocationTrackingStatusScreen({super.key});

  @override
  State<LocationTrackingStatusScreen> createState() =>
      _LocationTrackingStatusScreenState();
}

class _LocationTrackingStatusScreenState
    extends State<LocationTrackingStatusScreen> {
  bool _isLoading = true;
  bool _isServiceRunning = false;
  bool _isGpsEnabled = false;
  String? _recordingProblem;
  LocationPermission _permission = LocationPermission.denied;
  late final AppLifecycleListener _lifecycle;

  @override
  void initState() {
    super.initState();
    // The settings shown here are changed outside the app.
    _lifecycle = AppLifecycleListener(onResume: _checkStatus);
    _checkStatus();
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    super.dispose();
  }

  Future<void> _checkStatus() async {
    final running = await FlutterForegroundTask.isRunningService;
    final gps = await Geolocator.isLocationServiceEnabled();
    final perm = await Geolocator.checkPermission();
    final problem = await ForegroundLocationService.recordingProblem();
    if (!mounted) return;
    setState(() {
      _isServiceRunning = running;
      _isGpsEnabled = gps;
      _permission = perm;
      _recordingProblem = running ? problem : null;
      _isLoading = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final isRecording = _isServiceRunning && _recordingProblem == null;
    return Scaffold(
      appBar: AppBar(title: const Text('Location Tracking Status')),
      body: _isLoading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _checkStatus,
              child: ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  Card(
                    child: ListTile(
                      leading: Icon(
                        isRecording ? Icons.gps_fixed : Icons.gps_off,
                        color: isRecording ? Colors.green : Colors.grey,
                      ),
                      title: Text(
                        isRecording ? 'Tracking Active' : 'Tracking Inactive',
                      ),
                      subtitle: Text(
                        _recordingProblem ??
                            'Location pings are recorded every '
                                '${ForegroundLocationService.intervalMinutes} minutes '
                                'only while checked in, for up to '
                                '${ForegroundLocationService.maxShiftHours} hours.',
                      ),
                    ),
                  ),
                  const SizedBox(height: 12),
                  Card(
                    child: Column(
                      children: [
                        ListTile(
                          leading: const Icon(Icons.location_on),
                          title: const Text('Device GPS'),
                          subtitle: Text(_isGpsEnabled ? 'Enabled' : 'Disabled'),
                        ),
                        const Divider(height: 1),
                        ListTile(
                          leading: const Icon(Icons.security),
                          title: const Text('Location Permission'),
                          subtitle: Text(_permission.name),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 12),
                  const Card(
                    child: Padding(
                      padding: EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Battery Optimization Guidance',
                            style: TextStyle(fontWeight: FontWeight.bold),
                          ),
                          SizedBox(height: 6),
                          Text(
                            'On Xiaomi, Oppo, Vivo, Realme, and Samsung devices, '
                            'set AttendTrack HR battery usage to "Unrestricted" so '
                            'location tracking is not paused in the background.',
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
    );
  }
}
