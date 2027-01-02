import 'dart:async';
import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:latlong2/latlong.dart';
import 'package:uuid/uuid.dart';
import '../../core/network/api_error_mapper.dart';
import '../../core/network/dio_client.dart';
import 'field_visit_location_picker_screen.dart';
import 'field_visit_models.dart';
import 'field_visit_repository.dart';

class FieldVisitDashboardScreen extends ConsumerStatefulWidget {
  const FieldVisitDashboardScreen({
    super.key,
    required this.currentUserId,
    required this.currentUserRole,
  });

  final String currentUserId;
  final String currentUserRole;

  @override
  ConsumerState<FieldVisitDashboardScreen> createState() =>
      _FieldVisitDashboardScreenState();
}

class _FieldVisitDashboardScreenState
    extends ConsumerState<FieldVisitDashboardScreen> {
  List<FieldVisit> _visits = [];
  FieldVisitStatus? _filterStatus;
  bool _isLoading = true;
  bool _isLoadingMore = false;
  int _page = 1;
  int _totalPages = 1;

  /// Counts the reloads, so that a late answer to an earlier one is ignored.
  int _requests = 0;
  final bool _isSubmitting = false;
  bool _isSyncing = false;
  int _pendingOfflineCount = 0;
  StreamSubscription<List<ConnectivityResult>>? _connSub;
  String? _error;

  bool get _isHrOrAdmin =>
      widget.currentUserRole == 'HR' || widget.currentUserRole == 'ADMIN';

  bool get _isSupervisor => widget.currentUserRole == 'SUPERVISOR';

  bool get _isEmployee => widget.currentUserRole == 'EMPLOYEE';

  @override
  void initState() {
    super.initState();
    _loadVisits();
    _connSub = Connectivity().onConnectivityChanged.listen((results) {
      final hasNet = results.any((r) => r != ConnectivityResult.none);
      if (hasNet && _pendingOfflineCount > 0 && !_isSyncing) {
        _syncOffline();
      }
    });
  }

  @override
  void dispose() {
    _connSub?.cancel();
    super.dispose();
  }

  Future<void> _loadPendingCount() async {
    final offline =
        await ref.read(fieldVisitRepositoryProvider).getOfflineActions();
    if (!mounted) return;
    setState(
      () => _pendingOfflineCount = offline.where((a) => a.isPending).length,
    );
  }

  Future<void> _loadVisits() async {
    if (!mounted) return;
    final request = ++_requests;
    setState(() {
      _isLoading = true;
      _error = null;
    });
    try {
      final repo = ref.read(fieldVisitRepositoryProvider);
      // First, so the banner also shows when the list cannot load.
      await _loadPendingCount();
      final page = await repo.listVisits(status: _filterStatus);
      if (!mounted || request != _requests) return;
      setState(() {
        _visits = page.items;
        _totalPages = page.totalPages;
        _page = 1;
      });
    } catch (e) {
      if (mounted && request == _requests) {
        setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
      }
    } finally {
      if (mounted && request == _requests) setState(() => _isLoading = false);
    }
  }

  Future<void> _loadMore() async {
    if (_isLoadingMore) return;
    final request = _requests;
    setState(() => _isLoadingMore = true);
    try {
      final page = await ref
          .read(fieldVisitRepositoryProvider)
          .listVisits(status: _filterStatus, page: _page + 1);
      if (!mounted || request != _requests) return;
      setState(() {
        final known = _visits.map((v) => v.id).toSet();
        _visits = [
          ..._visits,
          ...page.items.where((v) => !known.contains(v.id)),
        ];
        _totalPages = page.totalPages;
        _page++;
      });
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _isLoadingMore = false);
    }
  }

  Color _statusColor(FieldVisitStatus status) {
    switch (status) {
      case FieldVisitStatus.ASSIGNED:
        return Colors.blue;
      case FieldVisitStatus.IN_PROGRESS:
        return Colors.orange;
      case FieldVisitStatus.COMPLETED:
        return Colors.green;
      case FieldVisitStatus.CANCELLED:
        return Colors.red;
    }
  }

  Future<void> _openCreateVisitDialog() async {
    if (_isSubmitting) return;
    final created = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (_) => const _CreateFieldVisitScreen()),
    );
    if (created == true) {
      await _loadVisits();
    }
  }

  Future<void> _syncOffline() async {
    if (_isSyncing) return;
    setState(() => _isSyncing = true);
    try {
      final result = await ref.read(fieldVisitRepositoryProvider).syncPendingActions();
      final error = result.error;
      final message = error == null
          ? 'Synced ${result.synced} pending offline visit action(s).'
          : '${result.synced > 0 ? 'Synced ${result.synced}. ' : ''}'
              '${result.failed} offline visit action(s) could not be synced. '
              '${ApiErrorMapper.toFriendlyMessage(error)}';
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(message)),
        );
      }
      if (error != null && ApiErrorMapper.isConnectionFailure(error)) {
        // Still offline: keep the list, so other visits can be opened.
        await _loadPendingCount();
      } else {
        await _loadVisits();
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _isSyncing = false);
    }
  }

  Future<void> _openVisitDetails(FieldVisit visit) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => FieldVisitDetailScreen(
          visitId: visit.id,
          initialVisit: visit,
          canAssign: _isHrOrAdmin,
          canUpdateStatus: (_isEmployee || _isSupervisor) &&
              visit.employeeId == widget.currentUserId,
          onUpdated: _loadVisits,
          onQueued: (action) {
            // The list cannot reload now, so show what the user saved.
            visit
              ..status = FieldVisitStatus.values.byName(action.status)
              ..remarks = action.remarks
              ..completionDetails = action.completionDetails;
            _loadPendingCount();
          },
        ),
      ),
    );
    // Saving may have sent earlier updates of this visit too.
    if (mounted) await _loadPendingCount();
  }

  @override
  Widget build(BuildContext context) {
    final title = _isHrOrAdmin
        ? 'Field Visit Dashboard'
        : _isSupervisor
            ? 'Team Field Visits'
            : 'My Assigned Visits';
    final hasMore = _page < _totalPages;

    return Scaffold(
      appBar: AppBar(title: Text(title)),
      floatingActionButton: _isHrOrAdmin
          ? FloatingActionButton.extended(
              onPressed: _isSubmitting ? null : _openCreateVisitDialog,
              icon: const Icon(Icons.add_location_alt),
              label: Text(_isSubmitting ? 'Saving...' : 'Assign Visit'),
            )
          : null,
      body: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          children: [
            if (_pendingOfflineCount > 0) ...[
              Card(
                color: Colors.amber.shade50,
                child: ListTile(
                  leading: const Icon(Icons.sync_problem, color: Colors.orange),
                  title: Text('$_pendingOfflineCount offline action(s) pending sync'),
                  trailing: FilledButton(
                    onPressed: _isSyncing ? null : _syncOffline,
                    child: Text(_isSyncing ? 'Syncing...' : 'Sync Now'),
                  ),
                ),
              ),
              const SizedBox(height: 8),
            ],
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                children: [
                  FilterChip(
                    label: const Text('All'),
                    selected: _filterStatus == null,
                    onSelected: (_) {
                      setState(() => _filterStatus = null);
                      _loadVisits();
                    },
                  ),
                  const SizedBox(width: 8),
                  ...FieldVisitStatus.values.map(
                    (s) => Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: FilterChip(
                        label: Text(s.name),
                        selected: _filterStatus == s,
                        onSelected: (_) {
                          setState(() => _filterStatus = s);
                          _loadVisits();
                        },
                      ),
                    ),
                  ),
                ],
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
                      : _visits.isEmpty
                          ? const Center(child: Text('No field visits found.'))
                          : RefreshIndicator(
                              onRefresh: _loadVisits,
                              child: ListView.builder(
                                // The last row must not hide behind the button.
                                padding:
                                    EdgeInsets.only(bottom: _isHrOrAdmin ? 88 : 0),
                                itemCount: _visits.length + (hasMore ? 1 : 0),
                                itemBuilder: (ctx, i) {
                                  if (i == _visits.length) {
                                    return Center(
                                      child: TextButton(
                                        onPressed: _isLoadingMore ? null : _loadMore,
                                        child: Text(
                                          _isLoadingMore ? 'Loading...' : 'Show More',
                                        ),
                                      ),
                                    );
                                  }
                                  final v = _visits[i];
                                  return Card(
                                    child: ListTile(
                                      title: Text(v.title),
                                      subtitle: Text(
                                        '${(v.customerName ?? '').isNotEmpty ? '${v.customerName} • ' : ''}'
                                        '${v.visitDate} ${v.scheduledTime}\n'
                                        'Assigned: ${v.employeeName}',
                                      ),
                                      trailing: Chip(
                                        label: Text(
                                          v.status.name,
                                          style: const TextStyle(
                                              color: Colors.white, fontSize: 11),
                                        ),
                                        backgroundColor: _statusColor(v.status),
                                      ),
                                      onTap: () => _openVisitDetails(v),
                                    ),
                                  );
                                },
                              ),
                            ),
            ),
          ],
        ),
      ),
    );
  }
}

class FieldVisitDetailScreen extends ConsumerStatefulWidget {
  const FieldVisitDetailScreen({
    super.key,
    required this.visitId,
    required this.initialVisit,
    required this.canAssign,
    required this.canUpdateStatus,
    required this.onUpdated,
    required this.onQueued,
  });

  final String visitId;
  final FieldVisit initialVisit;
  final bool canAssign;
  final bool canUpdateStatus;
  final VoidCallback onUpdated;
  final ValueChanged<OfflineVisitAction> onQueued;

  @override
  ConsumerState<FieldVisitDetailScreen> createState() =>
      _FieldVisitDetailScreenState();
}

class _FieldVisitDetailScreenState
    extends ConsumerState<FieldVisitDetailScreen> {
  late FieldVisit _visit;
  late FieldVisitStatus _status;
  late final TextEditingController _remarksCtrl;
  late final TextEditingController _completionCtrl;
  bool _isSaving = false;

  @override
  void initState() {
    super.initState();
    _visit = widget.initialVisit;
    _status = _visit.status;
    _remarksCtrl = TextEditingController(text: _visit.remarks ?? '');
    _completionCtrl =
        TextEditingController(text: _visit.completionDetails ?? '');
    _refreshDetail();
  }

  Future<void> _refreshDetail() async {
    try {
      final fresh = await ref
          .read(fieldVisitRepositoryProvider)
          .getVisit(widget.visitId);
      if (!mounted) return;
      setState(() {
        _visit = fresh;
        _status = fresh.status;
        _remarksCtrl.text = fresh.remarks ?? '';
        _completionCtrl.text = fresh.completionDetails ?? '';
      });
    } catch (_) {
      // Keep initial visit if offline/error
    }
  }

  @override
  void dispose() {
    _remarksCtrl.dispose();
    _completionCtrl.dispose();
    super.dispose();
  }

  Future<void> _saveUpdate() async {
    if (_isSaving) return;
    setState(() => _isSaving = true);
    try {
      final id = const Uuid().v4();
      final action = OfflineVisitAction(
        id: id,
        userId: _visit.employeeId,
        visitId: _visit.id,
        status: _status.name,
        remarks: _remarksCtrl.text.trim(),
        completionDetails: _completionCtrl.text.trim(),
        capturedAt: DateTime.now().toUtc().toIso8601String(),
        idempotencyKey: id,
      );
      final queued =
          await ref.read(fieldVisitRepositoryProvider).sendOrQueue(action);
      if (queued) {
        widget.onQueued(action);
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text(
                'Could not send now. Your update is saved on this phone and '
                'will be sent later.',
              ),
            ),
          );
        }
      } else {
        widget.onUpdated();
      }
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _isSaving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final v = _visit;
    return Scaffold(
      appBar: AppBar(title: Text(v.title)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Purpose: ${v.purpose}'),
                  const SizedBox(height: 6),
                  if ((v.customerName ?? '').isNotEmpty) ...[
                    Text('Customer: ${v.customerName}'),
                    const SizedBox(height: 6),
                  ],
                  if ((v.address ?? '').isNotEmpty) ...[
                    Text('Address: ${v.address}'),
                    const SizedBox(height: 6),
                  ],
                  Text('Schedule: ${v.visitDate} at ${v.scheduledTime}'),
                  const SizedBox(height: 6),
                  Text('Assigned To: ${v.employeeName} (${v.employeeId})'),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),
          if (widget.canUpdateStatus &&
              v.status != FieldVisitStatus.COMPLETED &&
              v.status != FieldVisitStatus.CANCELLED) ...[
            DropdownButtonFormField<FieldVisitStatus>(
              value: _status,
              items: FieldVisitStatus.values
                  .map((s) => DropdownMenuItem(value: s, child: Text(s.name)))
                  .toList(),
              onChanged: (val) => setState(() => _status = val ?? _status),
              decoration: const InputDecoration(
                labelText: 'Update Visit Status',
                border: OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _remarksCtrl,
              decoration: const InputDecoration(
                labelText: 'Visit Remarks',
                border: OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _completionCtrl,
              decoration: const InputDecoration(
                labelText: 'Completion Details',
                border: OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 16),
            FilledButton(
              onPressed: _isSaving ? null : _saveUpdate,
              child: Text(_isSaving ? 'Saving...' : 'Save Visit Update'),
            ),
          ] else ...[
            if (v.remarks != null && v.remarks!.isNotEmpty)
              Text('Remarks: ${v.remarks}'),
            if (v.completionDetails != null && v.completionDetails!.isNotEmpty)
              Text('Completion: ${v.completionDetails}'),
          ],
        ],
      ),
    );
  }
}


class _CreateFieldVisitScreen extends ConsumerStatefulWidget {
  const _CreateFieldVisitScreen();

  @override
  ConsumerState<_CreateFieldVisitScreen> createState() =>
      _CreateFieldVisitScreenState();
}

class _CreateFieldVisitScreenState
    extends ConsumerState<_CreateFieldVisitScreen> {
  final _titleCtrl = TextEditingController();
  final _purposeCtrl = TextEditingController();
  final _customerCtrl = TextEditingController();
  final _addressCtrl = TextEditingController();
  final _empSearchCtrl = TextEditingController();

  DateTime _selectedDate = DateTime.now();
  TimeOfDay _selectedTime = const TimeOfDay(hour: 10, minute: 30);

  List<Map<String, dynamic>> _employees = [];
  Map<String, dynamic>? _selectedEmployee;
  bool _loadingEmployees = true;

  List<Map<String, dynamic>> _geoResults = [];
  bool _geocoding = false;
  String? _geoError;
  LatLng? _pin;
  PickedLocation? _pickedLocation;
  bool _locationConfirmed = false;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _loadEmployees();
  }

  Future<void> _loadEmployees() async {
    try {
      final res = await ref.read(dioClientProvider).get<Map<String, dynamic>>(
        '/employees',
        queryParameters: {'limit': 100},
      );
      final data = res.data?['data'] as Map<String, dynamic>? ?? {};
      final items = (data['items'] as List<dynamic>? ?? [])
          .map((e) => Map<String, dynamic>.from(e as Map))
          .where((e) => e['isActive'] == true)
          .toList();
      if (mounted) setState(() => _employees = items);
    } catch (_) {
      // Handled by empty list
    } finally {
      if (mounted) setState(() => _loadingEmployees = false);
    }
  }

  Future<void> _searchAddress() async {
    final q = _addressCtrl.text.trim();
    if (q.length < 3) {
      setState(() => _geoError = 'Enter at least 3 characters to search.');
      return;
    }
    setState(() {
      _geocoding = true;
      _geoError = null;
      _geoResults = [];
      _locationConfirmed = false;
    });
    try {
      final results =
          await ref.read(fieldVisitRepositoryProvider).geocodeAddress(q);
      if (mounted) {
        setState(() {
          _geoResults = results;
          if (results.isEmpty) {
            _geoError = 'No matching addresses found.';
          }
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() => _geoError = ApiErrorMapper.toFriendlyMessage(e));
      }
    } finally {
      if (mounted) setState(() => _geocoding = false);
    }
  }

  Future<void> _submit() async {
    if (_titleCtrl.text.trim().isEmpty || _selectedEmployee == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Title and employee are required.'),
        ),
      );
      return;
    }
    if (_pickedLocation == null && (_pin == null || !_locationConfirmed)) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Please select and confirm a destination location.'),
        ),
      );
      return;
    }

    final lat = _pickedLocation?.lat ?? _pin!.latitude;
    final lng = _pickedLocation?.lng ?? _pin!.longitude;
    final addr = _addressCtrl.text.trim().isNotEmpty
        ? _addressCtrl.text.trim()
        : _pickedLocation?.address;

    setState(() => _saving = true);
    try {
      final dateStr = _selectedDate.toIso8601String().substring(0, 10);
      final timeStr = _selectedTime.format(context);
      await ref.read(fieldVisitRepositoryProvider).createVisit(
            title: _titleCtrl.text.trim(),
            purpose: _purposeCtrl.text.trim(),
            employeeId: _selectedEmployee!['id'].toString(),
            visitDate: dateStr,
            scheduledTime: timeStr,
            customerName: _customerCtrl.text.trim(),
            address: addr,
            lat: lat,
            lng: lng,
            locationSource: _pickedLocation?.source.name ?? 'SEARCH',
            destinationAccuracy: _pickedLocation?.accuracy,
            locationCapturedAt: _pickedLocation?.capturedAt?.toIso8601String(),
            locationConfirmedAt: _pickedLocation?.confirmedAt.toIso8601String(),
          );
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final q = _empSearchCtrl.text.trim().toLowerCase();
    final filteredEmps = _employees.where((e) {
      if (q.isEmpty) return true;
      final name = (e['name'] ?? '').toString().toLowerCase();
      final code = (e['employeeCode'] ?? '').toString().toLowerCase();
      return name.contains(q) || code.contains(q);
    }).toList();

    return Scaffold(
      appBar: AppBar(title: const Text('Create & Assign Field Visit')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          TextField(
            controller: _titleCtrl,
            decoration: const InputDecoration(
              labelText: 'Visit Title',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _purposeCtrl,
            decoration: const InputDecoration(
              labelText: 'Purpose',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _customerCtrl,
            decoration: const InputDecoration(
              labelText: 'Customer / Client Name (Optional)',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          FilledButton.icon(
            icon: const Icon(Icons.add_location_alt),
            label: Text(
              _pickedLocation == null
                  ? 'Select Location (GPS / Map / Search / Manual)'
                  : 'Location: ${_pickedLocation!.lat.toStringAsFixed(5)}, ${_pickedLocation!.lng.toStringAsFixed(5)} (${_pickedLocation!.source.name})',
            ),
            onPressed: () async {
              final picked = await Navigator.push<PickedLocation>(
                context,
                MaterialPageRoute(
                  builder: (_) => FieldVisitLocationPickerScreen(
                    initialLocation: _pickedLocation,
                  ),
                ),
              );
              if (picked != null) {
                setState(() {
                  _pickedLocation = picked;
                  _pin = LatLng(picked.lat, picked.lng);
                  _locationConfirmed = true;
                  if (picked.address != null &&
                      picked.address!.isNotEmpty &&
                      _addressCtrl.text.trim().isEmpty) {
                    _addressCtrl.text = picked.address!;
                  }
                });
              }
            },
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: OutlinedButton.icon(
                  icon: const Icon(Icons.calendar_today),
                  label: Text(_selectedDate.toIso8601String().substring(0, 10)),
                  onPressed: () async {
                    final picked = await showDatePicker(
                      context: context,
                      initialDate: _selectedDate,
                      firstDate: DateTime(2024),
                      lastDate: DateTime(2030),
                    );
                    if (picked != null) setState(() => _selectedDate = picked);
                  },
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: OutlinedButton.icon(
                  icon: const Icon(Icons.access_time),
                  label: Text(_selectedTime.format(context)),
                  onPressed: () async {
                    final picked = await showTimePicker(
                      context: context,
                      initialTime: _selectedTime,
                    );
                    if (picked != null) setState(() => _selectedTime = picked);
                  },
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          const Text('Select Employee', style: TextStyle(fontWeight: FontWeight.bold)),
          const SizedBox(height: 6),
          TextField(
            controller: _empSearchCtrl,
            decoration: const InputDecoration(
              hintText: 'Search by name or employee code...',
              prefixIcon: Icon(Icons.search),
              border: OutlineInputBorder(),
            ),
            onChanged: (_) => setState(() {}),
          ),
          const SizedBox(height: 6),
          if (_loadingEmployees)
            const LinearProgressIndicator()
          else if (_selectedEmployee != null)
            Card(
              color: Colors.teal.shade50,
              child: ListTile(
                title: Text(
                  '${_selectedEmployee!['name']} (${_selectedEmployee!['employeeCode'] ?? '--'})',
                ),
                subtitle: Text('${_selectedEmployee!['department'] ?? '--'}'),
                trailing: IconButton(
                  icon: const Icon(Icons.close),
                  onPressed: () => setState(() => _selectedEmployee = null),
                ),
              ),
            )
          else
            SizedBox(
              height: 140,
              child: ListView.builder(
                itemCount: filteredEmps.length,
                itemBuilder: (ctx, i) {
                  final e = filteredEmps[i];
                  return ListTile(
                    dense: true,
                    title: Text('${e['name']} (${e['employeeCode'] ?? '--'})'),
                    subtitle: Text('${e['department'] ?? '--'}'),
                    onTap: () => setState(() => _selectedEmployee = e),
                  );
                },
              ),
            ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _addressCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Visit Address',
                    border: OutlineInputBorder(),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              FilledButton(
                onPressed: _geocoding ? null : _searchAddress,
                child: _geocoding
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Text('Find'),
              ),
            ],
          ),
          if (_geoError != null) ...[
            const SizedBox(height: 6),
            Text(_geoError!, style: const TextStyle(color: Colors.red, fontSize: 12)),
          ],
          if (_geoResults.isNotEmpty) ...[
            const SizedBox(height: 8),
            ..._geoResults.map((r) => ListTile(
                  dense: true,
                  leading: const Icon(Icons.place),
                  title: Text(r['displayName'].toString(), maxLines: 2),
                  onTap: () {
                    setState(() {
                      _addressCtrl.text = r['displayName'].toString();
                      _pin = LatLng(
                        (r['lat'] as num).toDouble(),
                        (r['lng'] as num).toDouble(),
                      );
                      _geoResults = [];
                      _locationConfirmed = false;
                    });
                  },
                )),
          ],
          if (_pin != null) ...[
            const SizedBox(height: 12),
            SizedBox(
              height: 200,
              child: FlutterMap(
                options: MapOptions(
                  initialCenter: _pin!,
                  initialZoom: 15,
                  onTap: (_, point) {
                    setState(() {
                      _pin = point;
                      _locationConfirmed = false;
                    });
                  },
                ),
                children: [
                  TileLayer(
                    urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                    userAgentPackageName: 'com.attendtrack.hr',
                  ),
                  MarkerLayer(
                    markers: [
                      Marker(
                        point: _pin!,
                        width: 40,
                        height: 40,
                        child: const Icon(Icons.location_pin, color: Colors.red, size: 40),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(height: 6),
            Text(
              'Pin: ${_pin!.latitude.toStringAsFixed(6)}, ${_pin!.longitude.toStringAsFixed(6)} (Tap map to adjust)',
              style: const TextStyle(fontSize: 12),
            ),
            CheckboxListTile(
              value: _locationConfirmed,
              onChanged: (v) => setState(() => _locationConfirmed = v ?? false),
              title: const Text('Confirm destination location'),
              controlAffinity: ListTileControlAffinity.leading,
            ),
          ],
          const SizedBox(height: 16),
          SizedBox(
            width: double.infinity,
            child: FilledButton(
              onPressed: _saving ? null : _submit,
              child: Text(_saving ? 'Assigning...' : 'Assign Field Visit'),
            ),
          ),
        ],
      ),
    );
  }
}
