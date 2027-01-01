import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import '../../core/network/dio_client.dart';
import '../field_visits/field_visit_location_picker_screen.dart';
import '../field_visits/field_visit_models.dart';

class OfficeLocationsScreen extends ConsumerStatefulWidget {
  const OfficeLocationsScreen({super.key, this.currentUserRole});

  final String? currentUserRole;

  @override
  ConsumerState<OfficeLocationsScreen> createState() =>
      _OfficeLocationsScreenState();
}

class _OfficeLocationsScreenState extends ConsumerState<OfficeLocationsScreen> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _offices = [];

  @override
  void initState() {
    super.initState();
    if (widget.currentUserRole == 'ADMIN') {
      _load();
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await ref
          .read(dioClientProvider)
          .get<Map<String, dynamic>>('/config/offices');
      final raw = (res.data?['data'] as List<dynamic>?) ?? const [];
      if (mounted) {
        setState(() {
          _offices = raw.map((e) => Map<String, dynamic>.from(e as Map)).toList();
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _toggleActive(Map<String, dynamic> office) async {
    final currentlyActive = office['isActive'] == true;
    if (currentlyActive) {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Deactivate Office?'),
          content: Text(
            'Deactivating "${office['name']}" will stop using it for office geofence check-ins.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Deactivate'),
            ),
          ],
        ),
      );
      if (confirmed != true) return;
    }

    try {
      await ref.read(dioClientProvider).patch<void>(
        '/config/offices/${office['id']}',
        data: {'isActive': !currentlyActive},
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              !currentlyActive ? 'Office activated' : 'Office deactivated',
            ),
          ),
        );
      }
      await _load();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    }
  }

  Future<void> _openForm([Map<String, dynamic>? existing]) async {
    final nameCtrl = TextEditingController(text: existing?['name']?.toString() ?? '');
    final addrCtrl = TextEditingController(text: existing?['address']?.toString() ?? '');
    final latCtrl = TextEditingController(text: existing?['lat']?.toString() ?? '');
    final lngCtrl = TextEditingController(text: existing?['lng']?.toString() ?? '');
    final radCtrl = TextEditingController(
      text: (existing?['radiusMeters'] ?? 100).toString(),
    );
    String? formError;

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: Text(existing == null ? 'Add Office Location' : 'Edit Office Location'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                SizedBox(
                  width: double.infinity,
                  child: OutlinedButton.icon(
                    icon: const Icon(Icons.map_outlined),
                    label: const Text('Pick on Map / GPS / Search'),
                    onPressed: () async {
                      final initLat = double.tryParse(latCtrl.text.trim());
                      final initLng = double.tryParse(lngCtrl.text.trim());
                      final picked = await Navigator.push<PickedLocation>(
                        ctx,
                        MaterialPageRoute(
                          builder: (_) => FieldVisitLocationPickerScreen(
                            initialLocation: (initLat != null && initLng != null)
                                ? PickedLocation(
                                    lat: initLat,
                                    lng: initLng,
                                    address: addrCtrl.text.trim().isEmpty
                                        ? null
                                        : addrCtrl.text.trim(),
                                    source: LocationSource.MAP,
                                    confirmedAt: DateTime.now(),
                                  )
                                : null,
                          ),
                        ),
                      );
                      if (picked != null) {
                        latCtrl.text = picked.lat.toStringAsFixed(6);
                        lngCtrl.text = picked.lng.toStringAsFixed(6);
                        if (picked.address != null &&
                            picked.address!.isNotEmpty &&
                            addrCtrl.text.trim().isEmpty) {
                          addrCtrl.text = picked.address!;
                        }
                        setLocal(() => formError = null);
                      }
                    },
                  ),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: nameCtrl,
                  decoration: const InputDecoration(labelText: 'Office Name'),
                ),
                TextField(
                  controller: addrCtrl,
                  decoration: const InputDecoration(labelText: 'Address'),
                ),
                TextField(
                  controller: latCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true, signed: true),
                  decoration: const InputDecoration(labelText: 'Latitude (-90 to 90)'),
                ),
                TextField(
                  controller: lngCtrl,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true, signed: true),
                  decoration: const InputDecoration(labelText: 'Longitude (-180 to 180)'),
                ),
                TextField(
                  controller: radCtrl,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(labelText: 'Geofence Radius (metres)'),
                ),
                if (formError != null) ...[
                  const SizedBox(height: 8),
                  Text(formError!, style: const TextStyle(color: Colors.red, fontSize: 12)),
                ],
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () async {
                final name = nameCtrl.text.trim();
                final addr = addrCtrl.text.trim();
                final lat = double.tryParse(latCtrl.text.trim());
                final lng = double.tryParse(lngCtrl.text.trim());
                final rad = int.tryParse(radCtrl.text.trim());

                if (name.isEmpty || addr.isEmpty) {
                  setLocal(() => formError = 'Name and address are required.');
                  return;
                }
                if (lat == null || lat < -90 || lat > 90) {
                  setLocal(() => formError = 'Latitude must be between -90 and 90.');
                  return;
                }
                if (lng == null || lng < -180 || lng > 180) {
                  setLocal(() => formError = 'Longitude must be between -180 and 180.');
                  return;
                }
                if (rad == null || rad < 10 || rad > 10000) {
                  setLocal(() => formError = 'Radius must be between 10 and 10000 metres.');
                  return;
                }

                try {
                  final payload = {
                    'name': name,
                    'address': addr,
                    'lat': lat,
                    'lng': lng,
                    'radiusMeters': rad,
                  };
                  if (existing == null) {
                    await ref.read(dioClientProvider).post<void>('/config/offices', data: payload);
                  } else {
                    await ref.read(dioClientProvider).patch<void>(
                      '/config/offices/${existing['id']}',
                      data: payload,
                    );
                  }
                  if (ctx.mounted) Navigator.pop(ctx, true);
                } catch (e) {
                  setLocal(() => formError = ApiErrorMapper.toFriendlyMessage(e));
                }
              },
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );

    if (saved == true) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Office location saved.')),
        );
      }
      await _load();
    }
  }

  @override
  Widget build(BuildContext context) {
    if (widget.currentUserRole != 'ADMIN') {
      return Scaffold(
        appBar: AppBar(title: const Text('Office Locations')),
        body: const Center(
          child: Text('Access Denied: Admin only.'),
        ),
      );
    }
    return Scaffold(
      appBar: AppBar(title: const Text('Office Locations')),
      floatingActionButton: FloatingActionButton(
        onPressed: () => _openForm(),
        child: const Icon(Icons.add),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(_error!, style: const TextStyle(color: Colors.red)),
                      const SizedBox(height: 8),
                      FilledButton(onPressed: _load, child: const Text('Retry')),
                    ],
                  ),
                )
              : _offices.isEmpty
                  ? const Center(child: Text('No office locations configured.'))
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: ListView.builder(
                        padding: const EdgeInsets.all(16),
                        itemCount: _offices.length,
                        itemBuilder: (ctx, i) {
                          final o = _offices[i];
                          final active = o['isActive'] == true;
                          return Card(
                            child: ListTile(
                              title: Text('${o['name']} (${active ? 'Active' : 'Inactive'})'),
                              subtitle: Text(
                                '${o['address']}\n'
                                'Coords: ${o['lat']}, ${o['lng']} • Radius: ${o['radiusMeters']}m',
                              ),
                              isThreeLine: true,
                              trailing: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  IconButton(
                                    icon: const Icon(Icons.edit),
                                    onPressed: () => _openForm(o),
                                  ),
                                  Switch(
                                    value: active,
                                    onChanged: (_) => _toggleActive(o),
                                  ),
                                ],
                              ),
                            ),
                          );
                        },
                      ),
                    ),
    );
  }
}
