import 'package:flutter/material.dart';
import 'package:flutter_foreground_task/flutter_foreground_task.dart';
import 'package:geolocator/geolocator.dart';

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
  LocationPermission _permission = LocationPermission.denied;

  @override
  void initState() {
    super.initState();
    _checkStatus();
  }

  Future<void> _checkStatus() async {
    setState(() => _isLoading = true);
    final running = await FlutterForegroundTask.isRunningService;
    final gps = await Geolocator.isLocationServiceEnabled();
    final perm = await Geolocator.checkPermission();
    if (!mounted) return;
    setState(() {
      _isServiceRunning = running;
      _isGpsEnabled = gps;
      _permission = perm;
      _isLoading = false;
    });
  }

  @override
  Widget build(BuildContext context) {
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
                        _isServiceRunning
                            ? Icons.gps_fixed
                            : Icons.gps_off,
                        color: _isServiceRunning ? Colors.green : Colors.grey,
                      ),
                      title: Text(
                        _isServiceRunning
                            ? 'Hourly Tracking Active'
                            : 'Tracking Inactive (Check-In Required)',
                      ),
                      subtitle: const Text(
                        'Location pings are recorded once per hour only while checked in.',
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
                            'hourly check-in telemetry is not paused in the background.',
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
