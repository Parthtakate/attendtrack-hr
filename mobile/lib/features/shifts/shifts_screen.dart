import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import '../../core/network/dio_client.dart';

class ShiftsScreen extends ConsumerStatefulWidget {
  const ShiftsScreen({super.key, required this.currentUserRole});

  final String currentUserRole;

  @override
  ConsumerState<ShiftsScreen> createState() => _ShiftsScreenState();
}

class _ShiftsScreenState extends ConsumerState<ShiftsScreen> {
  bool _isLoading = true;
  String? _error;
  List<Map<String, dynamic>> _items = [];

  bool get _isHrOrAdmin =>
      widget.currentUserRole == 'HR' || widget.currentUserRole == 'ADMIN';

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _isLoading = true;
      _error = null;
    });
    try {
      final path = _isHrOrAdmin ? '/shifts' : '/shifts/my';
      final res = await ref.read(dioClientProvider).get<Map<String, dynamic>>(path);
      final list = (res.data?['data'] as List<dynamic>? ?? [])
          .cast<Map<String, dynamic>>();
      if (mounted) setState(() => _items = list);
    } catch (e) {
      if (mounted) setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  bool _isOvernight(String start, String end) {
    return start.compareTo(end) > 0;
  }

  Future<void> _openShiftFormDialog([Map<String, dynamic>? existing]) async {
    final isEdit = existing != null;
    final codeCtrl = TextEditingController(text: existing?['code']?.toString() ?? '');
    final nameCtrl = TextEditingController(text: existing?['name']?.toString() ?? '');
    final startCtrl = TextEditingController(text: existing?['startTime']?.toString() ?? '09:00');
    final endCtrl = TextEditingController(text: existing?['endTime']?.toString() ?? '18:00');
    final graceCtrl = TextEditingController(text: (existing?['graceMinutes'] ?? 10).toString());
    String? formError;

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: Text(isEdit ? 'Edit Shift' : 'Create Shift'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                if (!isEdit)
                  TextField(
                    controller: codeCtrl,
                    decoration: const InputDecoration(labelText: 'Shift Code'),
                  ),
                TextField(
                  controller: nameCtrl,
                  decoration: const InputDecoration(labelText: 'Shift Name'),
                ),
                TextField(
                  controller: startCtrl,
                  decoration: const InputDecoration(labelText: 'Start Time (HH:mm)'),
                ),
                TextField(
                  controller: endCtrl,
                  decoration: const InputDecoration(labelText: 'End Time (HH:mm)'),
                ),
                TextField(
                  controller: graceCtrl,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(labelText: 'Grace Period (min)'),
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
              onPressed: () {
                final timeRe = RegExp(r'^\d{2}:\d{2}$');
                if ((!isEdit && codeCtrl.text.trim().isEmpty) ||
                    nameCtrl.text.trim().isEmpty) {
                  setLocal(() => formError = 'Code and Name are required.');
                  return;
                }
                if (!timeRe.hasMatch(startCtrl.text.trim()) ||
                    !timeRe.hasMatch(endCtrl.text.trim())) {
                  setLocal(() => formError = 'Use HH:mm format (e.g. 09:00).');
                  return;
                }
                Navigator.pop(ctx, true);
              },
              child: Text(isEdit ? 'Save' : 'Create'),
            ),
          ],
        ),
      ),
    );
    if (ok != true) return;

    final start = startCtrl.text.trim();
    final end = endCtrl.text.trim();
    final overnight = _isOvernight(start, end);
    final grace = int.tryParse(graceCtrl.text.trim()) ?? 10;

    try {
      if (isEdit) {
        await ref.read(dioClientProvider).patch<void>(
          '/shifts/${existing['id']}',
          data: {
            'name': nameCtrl.text.trim(),
            'startTime': start,
            'endTime': end,
            'graceMinutes': grace,
            'isNightShift': overnight,
          },
        );
      } else {
        await ref.read(dioClientProvider).post<void>(
          '/shifts',
          data: {
            'code': codeCtrl.text.trim(),
            'name': nameCtrl.text.trim(),
            'startTime': start,
            'endTime': end,
            'graceMinutes': grace,
            'isNightShift': overnight,
          },
        );
      }
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(isEdit ? 'Shift updated.' : 'Shift created.')),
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

  Future<void> _deactivateShift(Map<String, dynamic> shift) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Deactivate Shift?'),
        content: Text('Deactivate "${shift['name']}" (${shift['code']})?'),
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

    try {
      await ref.read(dioClientProvider).patch<void>(
        '/shifts/${shift['id']}',
        data: {'isActive': false},
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Shift deactivated.')),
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

  Future<void> _openAssignDialog(Map<String, dynamic> shift) async {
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
    String? selectedEmpId;
    final today = DateTime.now().toIso8601String().substring(0, 10);

    final ok = await showDialog<bool>(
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
            title: Text('Assign ${shift['name']}'),
            content: SizedBox(
              width: double.maxFinite,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  TextField(
                    controller: searchCtrl,
                    decoration: const InputDecoration(
                      labelText: 'Search Employee (Name or Code)',
                      prefixIcon: Icon(Icons.search),
                    ),
                    onChanged: (_) => setLocal(() {}),
                  ),
                  const SizedBox(height: 8),
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxHeight: 220),
                    child: RadioGroup<String>(
                      groupValue: selectedEmpId,
                      onChanged: (v) => setLocal(() => selectedEmpId = v),
                      child: ListView.builder(
                        shrinkWrap: true,
                        itemCount: filtered.length,
                        itemBuilder: (c, idx) {
                          final emp = filtered[idx];
                          final id = emp['id'] as String;
                          return RadioListTile<String>(
                            dense: true,
                            value: id,
                            title: Text('${emp['name']} (${emp['employeeCode'] ?? '--'})'),
                            subtitle: Text('${emp['department'] ?? '--'}'),
                          );
                        },
                      ),
                    ),
                  ),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: const Text('Cancel'),
              ),
              FilledButton(
                onPressed: selectedEmpId == null
                    ? null
                    : () => Navigator.pop(ctx, true),
                child: const Text('Assign'),
              ),
            ],
          );
        },
      ),
    );

    if (ok != true || selectedEmpId == null) return;

    try {
      await ref.read(dioClientProvider).post<void>(
        '/shifts/assign',
        data: {
          'employeeId': selectedEmpId,
          'shiftId': shift['id'],
          'effectiveFrom': today,
        },
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Shift assigned successfully.')),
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

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(_isHrOrAdmin ? 'Shift Management' : 'My Shifts')),
      floatingActionButton: _isHrOrAdmin
          ? FloatingActionButton.extended(
              onPressed: () => _openShiftFormDialog(),
              icon: const Icon(Icons.add),
              label: const Text('New Shift'),
            )
          : null,
      body: _isLoading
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
              : _items.isEmpty
                  ? const Center(child: Text('No shifts found.'))
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: ListView.builder(
                        padding: const EdgeInsets.all(16),
                        itemCount: _items.length,
                        itemBuilder: (ctx, i) {
                          final item = _items[i];
                          final shift = _isHrOrAdmin
                              ? item
                              : (item['shift'] as Map<String, dynamic>? ?? item);
                          final overnight = shift['isNightShift'] == true ||
                              _isOvernight(
                                (shift['startTime'] ?? '').toString(),
                                (shift['endTime'] ?? '').toString(),
                              );
                          final assigned = (shift['assignments'] as List<dynamic>? ?? [])
                              .map((e) {
                                final emp = (e as Map<String, dynamic>)['employee']
                                    as Map<String, dynamic>?;
                                if (emp == null) return null;
                                return '${emp['name']} (${emp['employeeCode'] ?? '--'})';
                              })
                              .whereType<String>()
                              .toList();
                          return Card(
                            child: ListTile(
                              leading: const Icon(Icons.schedule),
                              title: Text('${shift['name']} (${shift['code']})'),
                              subtitle: Text(
                                '${shift['startTime']} - ${shift['endTime']}'
                                '${overnight ? ' (Overnight)' : ''} • '
                                'Grace: ${shift['graceMinutes']}m\n'
                                '${assigned.isEmpty ? 'No employees assigned' : 'Assigned: ${assigned.join(', ')}'}',
                              ),
                              isThreeLine: true,
                              trailing: _isHrOrAdmin
                                  ? PopupMenuButton<String>(
                                      onSelected: (v) {
                                        if (v == 'edit') _openShiftFormDialog(shift);
                                        if (v == 'assign') _openAssignDialog(shift);
                                        if (v == 'deactivate') _deactivateShift(shift);
                                      },
                                      itemBuilder: (_) => const [
                                        PopupMenuItem(value: 'edit', child: Text('Edit Shift')),
                                        PopupMenuItem(value: 'assign', child: Text('Assign Employee')),
                                        PopupMenuItem(value: 'deactivate', child: Text('Deactivate')),
                                      ],
                                    )
                                  : null,
                            ),
                          );
                        },
                      ),
                    ),
    );
  }
}
