import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'field_visit_models.dart';
import 'field_visit_repository.dart';

class FieldVisitLocationPickerScreen extends ConsumerStatefulWidget {
  const FieldVisitLocationPickerScreen({
    super.key,
    this.initialLocation,
  });

  final PickedLocation? initialLocation;

  @override
  ConsumerState<FieldVisitLocationPickerScreen> createState() =>
      _FieldVisitLocationPickerScreenState();
}

class _FieldVisitLocationPickerScreenState
    extends ConsumerState<FieldVisitLocationPickerScreen> {
  final MapController _mapController = MapController();
  final _searchCtrl = TextEditingController();
  final _latCtrl = TextEditingController();
  final _lngCtrl = TextEditingController();

  LatLng _selected = const LatLng(19.0760, 72.8777);
  LatLng? _currentGps;
  bool _hasSelection = false;
  LocationSource _source = LocationSource.MAP;
  double? _accuracy;
  DateTime? _capturedAt;
  String? _address;
  bool _gpsLoading = false;
  bool _searching = false;
  bool _reverseGeocoding = false;
  String? _error;
  List<Map<String, dynamic>> _searchResults = [];

  @override
  void initState() {
    super.initState();
    final init = widget.initialLocation;
    if (init != null) {
      _selected = LatLng(init.lat, init.lng);
      _hasSelection = true;
      _source = init.source;
      _accuracy = init.accuracy;
      _capturedAt = init.capturedAt;
      _address = init.address;
      _latCtrl.text = init.lat.toStringAsFixed(6);
      _lngCtrl.text = init.lng.toStringAsFixed(6);
    }
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    _latCtrl.dispose();
    _lngCtrl.dispose();
    super.dispose();
  }

  Future<void> _captureCurrentGps() async {
    setState(() {
      _gpsLoading = true;
      _error = null;
    });
    try {
      final enabled = await Geolocator.isLocationServiceEnabled();
      if (!enabled) {
        setState(() => _error = 'Location services are disabled. Please enable GPS.');
        return;
      }
      var perm = await Geolocator.checkPermission();
      if (perm == LocationPermission.denied) {
        perm = await Geolocator.requestPermission();
      }
      if (perm == LocationPermission.denied ||
          perm == LocationPermission.deniedForever) {
        setState(() => _error = 'Location permission denied.');
        return;
      }

      final pos = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: Duration(seconds: 15),
        ),
      );
      final point = LatLng(pos.latitude, pos.longitude);
      setState(() {
        _currentGps = point;
        _selected = point;
        _hasSelection = true;
        _source = LocationSource.CURRENT_GPS;
        _accuracy = pos.accuracy;
        _capturedAt = DateTime.now();
        _latCtrl.text = pos.latitude.toStringAsFixed(6);
        _lngCtrl.text = pos.longitude.toStringAsFixed(6);
      });
      _mapController.move(point, 16);
      await _tryReverseGeocode(point.latitude, point.longitude);
    } catch (_) {
      setState(() => _error =
          'Could not get your location. Please try again or tap the map.');
    } finally {
      if (mounted) setState(() => _gpsLoading = false);
    }
  }

  Future<void> _tryReverseGeocode(double lat, double lng) async {
    setState(() => _reverseGeocoding = true);
    final addr = await ref.read(fieldVisitRepositoryProvider).reverseGeocode(lat, lng);
    if (mounted) {
      setState(() {
        _address = addr;
        _reverseGeocoding = false;
      });
    }
  }

  Future<void> _searchAddress() async {
    final q = _searchCtrl.text.trim();
    if (q.length < 3) {
      setState(() => _error = 'Enter at least 3 characters to search.');
      return;
    }
    setState(() {
      _searching = true;
      _error = null;
    });
    try {
      final res = await ref.read(fieldVisitRepositoryProvider).geocodeAddress(q);
      if (mounted) {
        setState(() {
          _searchResults = res;
          if (res.isEmpty) {
            _error = 'No address results found. You can still tap the map or use GPS.';
          }
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() => _error = 'Address search unavailable. Use GPS or map pin.');
      }
    } finally {
      if (mounted) setState(() => _searching = false);
    }
  }

  void _applyManualCoords() {
    final lat = double.tryParse(_latCtrl.text.trim());
    final lng = double.tryParse(_lngCtrl.text.trim());
    if (lat == null || lat < -90 || lat > 90) {
      setState(() => _error = 'Latitude must be between -90 and 90.');
      return;
    }
    if (lng == null || lng < -180 || lng > 180) {
      setState(() => _error = 'Longitude must be between -180 and 180.');
      return;
    }
    final point = LatLng(lat, lng);
    setState(() {
      _error = null;
      _selected = point;
      _hasSelection = true;
      _source = LocationSource.MANUAL;
      _accuracy = null;
      _capturedAt = DateTime.now();
    });
    _mapController.move(point, 16);
    _tryReverseGeocode(lat, lng);
  }

  void _onMapTap(LatLng point) {
    setState(() {
      _selected = point;
      _hasSelection = true;
      _source = LocationSource.MAP;
      _capturedAt = DateTime.now();
      _latCtrl.text = point.latitude.toStringAsFixed(6);
      _lngCtrl.text = point.longitude.toStringAsFixed(6);
    });
    _tryReverseGeocode(point.latitude, point.longitude);
  }

  void _confirm() {
    if (!_hasSelection) {
      setState(() => _error = 'Please capture GPS, tap the map, or enter coordinates.');
      return;
    }
    Navigator.pop(
      context,
      PickedLocation(
        lat: _selected.latitude,
        lng: _selected.longitude,
        address: _address,
        source: _source,
        accuracy: _accuracy,
        capturedAt: _capturedAt,
        confirmedAt: DateTime.now(),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final poorAccuracy = _accuracy != null && _accuracy! > 75;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Select Visit Location'),
        actions: [
          TextButton(
            onPressed: _hasSelection ? _confirm : null,
            child: const Text('CONFIRM'),
          ),
        ],
      ),
      body: Column(
        children: [
          Expanded(
            flex: 5,
            child: Stack(
              children: [
                FlutterMap(
                  mapController: _mapController,
                  options: MapOptions(
                    initialCenter: _selected,
                    initialZoom: _hasSelection ? 16 : 12,
                    onTap: (_, point) => _onMapTap(point),
                  ),
                  children: [
                    TileLayer(
                      urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                      userAgentPackageName: 'com.attendtrack.hr',
                    ),
                    MarkerLayer(
                      markers: [
                        if (_currentGps != null)
                          Marker(
                            point: _currentGps!,
                            width: 36,
                            height: 36,
                            child: const Icon(
                              Icons.my_location,
                              color: Colors.blue,
                              size: 28,
                            ),
                          ),
                        if (_hasSelection)
                          Marker(
                            point: _selected,
                            width: 44,
                            height: 44,
                            child: const Icon(
                              Icons.location_pin,
                              color: Colors.red,
                              size: 40,
                            ),
                          ),
                      ],
                    ),
                  ],
                ),
                Positioned(
                  right: 12,
                  bottom: 12,
                  child: FloatingActionButton.extended(
                    heroTag: 'gps_btn',
                    onPressed: _gpsLoading ? null : _captureCurrentGps,
                    icon: _gpsLoading
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.gps_fixed),
                    label: const Text('Current GPS'),
                  ),
                ),
              ],
            ),
          ),
          Expanded(
            flex: 6,
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (_error != null)
                    Container(
                      padding: const EdgeInsets.all(8),
                      margin: const EdgeInsets.only(bottom: 8),
                      color: Colors.red.shade50,
                      child: Text(
                        _error!,
                        style: TextStyle(color: Colors.red.shade800, fontSize: 12),
                      ),
                    ),
                  if (_hasSelection) ...[
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(10),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Selected (${_source.name}): '
                              '${_selected.latitude.toStringAsFixed(6)}, '
                              '${_selected.longitude.toStringAsFixed(6)}',
                              style: const TextStyle(fontWeight: FontWeight.bold),
                            ),
                            if (_accuracy != null)
                              Text(
                                'GPS Accuracy: ${_accuracy!.toStringAsFixed(1)}m'
                                '${poorAccuracy ? ' (LOW CONFIDENCE - adjust pin if needed)' : ''}',
                                style: TextStyle(
                                  color: poorAccuracy ? Colors.orange.shade800 : Colors.green.shade700,
                                  fontSize: 12,
                                ),
                              ),
                            const SizedBox(height: 4),
                            Text(
                              _reverseGeocoding
                                  ? 'Resolving address...'
                                  : (_address ?? 'Address unavailable (coordinates saved)'),
                              style: const TextStyle(fontSize: 12),
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 8),
                  ],
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: _searchCtrl,
                          decoration: const InputDecoration(
                            labelText: 'Search Address (Optional)',
                            border: OutlineInputBorder(),
                            isDense: true,
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      FilledButton(
                        onPressed: _searching ? null : _searchAddress,
                        child: _searching
                            ? const SizedBox(
                                width: 16,
                                height: 16,
                                child: CircularProgressIndicator(strokeWidth: 2),
                              )
                            : const Text('Search'),
                      ),
                    ],
                  ),
                  if (_searchResults.isNotEmpty) ...[
                    const SizedBox(height: 6),
                    ConstrainedBox(
                      constraints: const BoxConstraints(maxHeight: 140),
                      child: ListView.builder(
                        shrinkWrap: true,
                        itemCount: _searchResults.length,
                        itemBuilder: (ctx, i) {
                          final r = _searchResults[i];
                          return ListTile(
                            dense: true,
                            title: Text(
                              r['displayName']?.toString() ?? '',
                              maxLines: 3,
                              overflow: TextOverflow.ellipsis,
                            ),
                            onTap: () {
                              final lat = (r['lat'] as num).toDouble();
                              final lng = (r['lng'] as num).toDouble();
                              final pt = LatLng(lat, lng);
                              setState(() {
                                _selected = pt;
                                _hasSelection = true;
                                _source = LocationSource.SEARCH;
                                _address = r['displayName']?.toString();
                                _capturedAt = DateTime.now();
                                _latCtrl.text = lat.toStringAsFixed(6);
                                _lngCtrl.text = lng.toStringAsFixed(6);
                              });
                              _mapController.move(pt, 16);
                            },
                          );
                        },
                      ),
                    ),
                  ],
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: _latCtrl,
                          keyboardType: const TextInputType.numberWithOptions(
                            decimal: true,
                            signed: true,
                          ),
                          decoration: const InputDecoration(
                            labelText: 'Latitude (-90..90)',
                            border: OutlineInputBorder(),
                            isDense: true,
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: TextField(
                          controller: _lngCtrl,
                          keyboardType: const TextInputType.numberWithOptions(
                            decimal: true,
                            signed: true,
                          ),
                          decoration: const InputDecoration(
                            labelText: 'Longitude (-180..180)',
                            border: OutlineInputBorder(),
                            isDense: true,
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      OutlinedButton(
                        onPressed: _applyManualCoords,
                        child: const Text('Go'),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  FilledButton.icon(
                    onPressed: _hasSelection ? _confirm : null,
                    icon: const Icon(Icons.check),
                    label: const Text('Confirm Location'),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
