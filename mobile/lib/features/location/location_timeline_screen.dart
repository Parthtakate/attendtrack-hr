import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:latlong2/latlong.dart';
import '../../core/network/api_error_mapper.dart';
import '../../core/network/dio_client.dart';
import '../../core/services/foreground_location_service.dart';
import '../../shared/ist_time.dart';
import 'location_timeline_repository.dart';

class LocationTimelineScreen extends ConsumerStatefulWidget {
  const LocationTimelineScreen({
    super.key,
    required this.currentUserId,
    required this.currentUserRole,
    this.employeeId,
    this.employeeLabel,
    this.date,
  });

  final String currentUserId;
  final String currentUserRole;

  /// Whose timeline is shown first, and of which day. By default the user's
  /// own, of today.
  final String? employeeId;
  final String? employeeLabel;
  final DateTime? date;

  @override
  ConsumerState<LocationTimelineScreen> createState() =>
      _LocationTimelineScreenState();
}

class _LocationTimelineScreenState
    extends ConsumerState<LocationTimelineScreen> {
  late final TextEditingController _employeeIdController;
  late String _selectedEmployeeLabel = widget.employeeLabel ?? 'My Timeline';
  late DateTime _selectedDate = widget.date ?? DateTime.now();
  bool _isLoading = false;
  String? _error;
  LocationTimelineData? _timeline;
  TimelinePoint? _selectedPoint;

  bool get _canFilterEmployees =>
      widget.currentUserRole == 'ADMIN' ||
      widget.currentUserRole == 'HR' ||
      widget.currentUserRole == 'SUPERVISOR';

  @override
  void initState() {
    super.initState();
    _employeeIdController = TextEditingController(
      text: widget.employeeId ?? widget.currentUserId,
    );
    _loadTimeline();
  }

  @override
  void dispose() {
    _employeeIdController.dispose();
    super.dispose();
  }

  String get _formattedDate =>
      '${_selectedDate.year.toString().padLeft(4, '0')}-'
      '${_selectedDate.month.toString().padLeft(2, '0')}-'
      '${_selectedDate.day.toString().padLeft(2, '0')}';

  Future<void> _loadTimeline() async {
    setState(() {
      _isLoading = true;
      _error = null;
      _timeline = null;
      _selectedPoint = null;
    });

    try {
      final repo = ref.read(locationTimelineRepositoryProvider);
      final data = await repo.getTimeline(
        employeeId: _employeeIdController.text.trim(),
        date: _formattedDate,
      );
      if (!mounted) return;
      setState(() => _timeline = data);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) {
        setState(() => _isLoading = false);
      }
    }
  }

  Future<void> _pickEmployee() async {
    List<Map<String, dynamic>> employees = [];
    try {
      final res = await ref.read(dioClientProvider).get<Map<String, dynamic>>(
        '/employees',
        queryParameters: {'limit': 100},
      );
      final data = res.data?['data'] as Map<String, dynamic>? ?? {};
      employees = (data['items'] as List<dynamic>? ?? [])
          .cast<Map<String, dynamic>>();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
      return;
    }

    if (!mounted) return;
    final searchCtrl = TextEditingController();
    final picked = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) {
          final q = searchCtrl.text.trim().toLowerCase();
          final filtered = employees.where((e) {
            final name = (e['name'] ?? '').toString().toLowerCase();
            final code = (e['employeeCode'] ?? '').toString().toLowerCase();
            return q.isEmpty || name.contains(q) || code.contains(q);
          }).toList();

          return AlertDialog(
            title: const Text('Select Employee'),
            content: SizedBox(
              width: double.maxFinite,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  TextField(
                    controller: searchCtrl,
                    decoration: const InputDecoration(
                      labelText: 'Search by name or code',
                      prefixIcon: Icon(Icons.search),
                    ),
                    onChanged: (_) => setLocal(() {}),
                  ),
                  const SizedBox(height: 8),
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxHeight: 240),
                    child: ListView.builder(
                      shrinkWrap: true,
                      itemCount: filtered.length,
                      itemBuilder: (c, idx) {
                        final emp = filtered[idx];
                        return ListTile(
                          dense: true,
                          title: Text('${emp['name']} (${emp['employeeCode'] ?? '--'})'),
                          subtitle: Text(
                            '${emp['department'] ?? '--'} • ${emp['designation'] ?? '--'}',
                          ),
                          onTap: () => Navigator.pop(ctx, emp),
                        );
                      },
                    ),
                  ),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('Cancel'),
              ),
            ],
          );
        },
      ),
    );

    if (picked != null) {
      setState(() {
        _employeeIdController.text = picked['id'] as String;
        _selectedEmployeeLabel =
            '${picked['name']} (${picked['employeeCode'] ?? '--'})';
      });
      await _loadTimeline();
    }
  }

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _selectedDate,
      firstDate: DateTime(2024),
      lastDate: DateTime.now(),
    );
    if (picked != null) {
      setState(() => _selectedDate = picked);
      await _loadTimeline();
    }
  }

  Color _markerColor(String type) {
    switch (type) {
      case 'CHECK_IN':
        return Colors.green;
      case 'CHECK_OUT':
        return Colors.red;
      default:
        return Colors.blue;
    }
  }

  @override
  Widget build(BuildContext context) {
    final points = _timeline?.points ?? [];
    final current = _timeline?.currentPoint;
    final distanceKm =
        ((_timeline?.totalDistanceMetres ?? 0) / 1000).toStringAsFixed(2);

    return Scaffold(
      appBar: AppBar(title: const Text('Location Timeline')),
      body: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          children: [
            Row(
              children: [
                if (_canFilterEmployees)
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: _pickEmployee,
                      icon: const Icon(Icons.person_search, size: 18),
                      label: Text(
                        _selectedEmployeeLabel,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ),
                if (_canFilterEmployees) const SizedBox(width: 8),
                OutlinedButton.icon(
                  onPressed: _pickDate,
                  icon: const Icon(Icons.calendar_today, size: 16),
                  label: Text(_formattedDate),
                ),
                const SizedBox(width: 8),
                FilledButton(
                  onPressed: _isLoading ? null : _loadTimeline,
                  child: const Text('Load'),
                ),
              ],
            ),
            const SizedBox(height: 12),
            if (current != null)
              Card(
                child: ListTile(
                  leading: const Icon(Icons.my_location, color: Colors.orange),
                  title: const Text('Current Location'),
                  subtitle: Text(
                    'Last updated: '
                    '${formatIstTime((_timeline?.lastLocationAt ?? current.timestamp).toIso8601String())}'
                    ' • Every ${ForegroundLocationService.intervalMinutes} minutes',
                  ),
                ),
              ),
            if (_timeline != null)
              Card(
                child: ListTile(
                  leading: const Icon(Icons.route),
                  title: Text('Approx. Distance: $distanceKm km'),
                  subtitle: Text('Recorded points: ${points.length}'),
                ),
              ),
            const SizedBox(height: 12),
            Expanded(
              child: _isLoading
                  ? const Center(child: CircularProgressIndicator())
                  : _error != null
                      ? Center(
                          child: Text(
                            _error!,
                            style: const TextStyle(color: Colors.red),
                          ),
                        )
                      : points.isEmpty
                          ? const Center(
                              child: Text('No location points recorded for this date.'),
                            )
                          : _TimelineMapCanvas(
                              points: points,
                              current: current,
                              markerColor: _markerColor,
                              onSelectPoint: (pt) =>
                                  setState(() => _selectedPoint = pt),
                            ),
            ),
            if (_selectedPoint != null)
              Card(
                color: Theme.of(context).colorScheme.surfaceContainerHighest,
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        _selectedPoint!.type,
                        style: const TextStyle(fontWeight: FontWeight.bold),
                      ),
                      Text('Time: ${_selectedPoint!.timestamp.toLocal()}'),
                      Text(
                        'Location: ${_selectedPoint!.lat.toStringAsFixed(5)}, '
                        '${_selectedPoint!.lng.toStringAsFixed(5)}',
                      ),
                      if (_selectedPoint!.accuracy != null)
                        Text(
                          'Accuracy: ${_selectedPoint!.accuracy!.toStringAsFixed(1)} m',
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

class _TimelineMapCanvas extends StatefulWidget {
  const _TimelineMapCanvas({
    required this.points,
    required this.current,
    required this.markerColor,
    required this.onSelectPoint,
  });

  final List<TimelinePoint> points;
  final TimelinePoint? current;
  final Color Function(String) markerColor;
  final ValueChanged<TimelinePoint> onSelectPoint;

  @override
  State<_TimelineMapCanvas> createState() => _TimelineMapCanvasState();
}

class _TimelineMapCanvasState extends State<_TimelineMapCanvas> {
  String? _tileError;

  @override
  Widget build(BuildContext context) {
    final points = widget.points;
    final latLngs = points.map((p) => LatLng(p.lat, p.lng)).toList();
    // Opens close to where the person is now, else on the whole route.
    final mapOptions = latLngs.length == 1 || widget.current != null
        ? MapOptions(
            initialCenter: latLngs.last,
            initialZoom: 16,
          )
        : MapOptions(
            initialCameraFit: CameraFit.bounds(
              bounds: LatLngBounds.fromPoints(latLngs),
              padding: const EdgeInsets.all(48),
            ),
          );

    return ClipRRect(
      borderRadius: BorderRadius.circular(12),
      child: Stack(
        children: [
          FlutterMap(
            options: mapOptions,
            children: [
              TileLayer(
                urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                userAgentPackageName: 'com.attendtrack.hr',
                errorTileCallback: (tile, error, stackTrace) {
                  debugPrint('OSM tile error (${tile.coordinates}): $error');
                  if (mounted && _tileError == null) {
                    setState(() => _tileError = 'Some of the map could not be loaded.');
                  }
                },
              ),
              if (latLngs.length >= 2)
                PolylineLayer(
                  polylines: [
                    Polyline(
                      points: latLngs,
                      strokeWidth: 4,
                      color: Colors.indigo,
                    ),
                  ],
                ),
              MarkerLayer(
                markers: [
                  for (final pt in points)
                    Marker(
                      point: LatLng(pt.lat, pt.lng),
                      width: 32,
                      height: 32,
                      child: GestureDetector(
                        onTap: () => widget.onSelectPoint(pt),
                        child: Container(
                          decoration: BoxDecoration(
                            color: pt == widget.current
                                ? Colors.orange
                                : widget.markerColor(pt.type),
                            shape: BoxShape.circle,
                            border: Border.all(color: Colors.white, width: 2),
                          ),
                          child: Icon(
                            pt == widget.current
                                ? Icons.my_location
                                : Icons.location_on,
                            color: Colors.white,
                            size: 16,
                          ),
                        ),
                      ),
                    ),
                ],
              ),
              const RichAttributionWidget(
                attributions: [
                  TextSourceAttribution('OpenStreetMap contributors'),
                ],
              ),
            ],
          ),
          if (_tileError != null)
            Positioned(
              top: 8,
              left: 8,
              right: 8,
              child: Material(
                color: Colors.amber.shade100,
                borderRadius: BorderRadius.circular(8),
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  child: Text(
                    _tileError!,
                    style: const TextStyle(fontSize: 12, color: Colors.black87),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
