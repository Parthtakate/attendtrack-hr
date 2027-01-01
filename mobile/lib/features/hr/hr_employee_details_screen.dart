import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import '../payroll/payroll_labels.dart';
import 'employees_repository.dart';

class HrEmployeeDetailsScreen extends ConsumerStatefulWidget {
  const HrEmployeeDetailsScreen({super.key, required this.employeeId});

  final String employeeId;

  @override
  ConsumerState<HrEmployeeDetailsScreen> createState() =>
      _HrEmployeeDetailsScreenState();
}

class _HrEmployeeDetailsScreenState
    extends ConsumerState<HrEmployeeDetailsScreen> {
  bool _isLoading = true;
  String? _error;
  Map<String, dynamic>? _emp;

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
      final data = await ref
          .read(employeesRepositoryProvider)
          .getEmployee(widget.employeeId);
      if (mounted) setState(() => _emp = data);
    } catch (e) {
      if (mounted) setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  String _iso(DateTime d) =>
      '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-'
      '${d.day.toString().padLeft(2, '0')}';

  DateTime? _parseDate(dynamic value) {
    final raw = value?.toString();
    if (raw == null || raw.isEmpty) return null;
    return DateTime.tryParse(raw.length >= 10 ? raw.substring(0, 10) : raw);
  }

  String _dateOnly(dynamic value) {
    final raw = value?.toString();
    if (raw == null || raw.isEmpty) return 'Not set';
    return raw.length >= 10 ? raw.substring(0, 10) : raw;
  }

  Future<void> _editEmploymentDates() async {
    final emp = _emp;
    if (emp == null) return;

    DateTime? joining = _parseDate(emp['dateOfJoining']);
    DateTime? exit = _parseDate(emp['exitDate']);
    String? dateError;

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          title: const Text('Employment dates'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Date of joining'),
                  subtitle: Text(joining == null ? 'Not set' : _iso(joining!)),
                  trailing: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      IconButton(
                        tooltip: 'Pick date of joining',
                        icon: const Icon(Icons.calendar_today),
                        onPressed: () async {
                          final picked = await showDatePicker(
                            context: ctx,
                            initialDate: joining ?? DateTime.now(),
                            firstDate: DateTime(2000),
                            lastDate: DateTime(2100),
                          );
                          if (picked != null) {
                            setDialogState(() {
                              joining = picked;
                              dateError = null;
                            });
                          }
                        },
                      ),
                      IconButton(
                        tooltip: 'Clear date of joining',
                        icon: const Icon(Icons.clear),
                        onPressed: () => setDialogState(() => joining = null),
                      ),
                    ],
                  ),
                ),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Exit date'),
                  subtitle: Text(exit == null ? 'Not set' : _iso(exit!)),
                  trailing: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      IconButton(
                        tooltip: 'Pick exit date',
                        icon: const Icon(Icons.calendar_today),
                        onPressed: () async {
                          final picked = await showDatePicker(
                            context: ctx,
                            initialDate: exit ?? joining ?? DateTime.now(),
                            firstDate: DateTime(2000),
                            lastDate: DateTime(2100),
                          );
                          if (picked != null) {
                            setDialogState(() {
                              exit = picked;
                              dateError = null;
                            });
                          }
                        },
                      ),
                      IconButton(
                        tooltip: 'Clear exit date',
                        icon: const Icon(Icons.clear),
                        onPressed: () => setDialogState(() => exit = null),
                      ),
                    ],
                  ),
                ),
                if (dateError != null)
                  Text(
                    dateError!,
                    style: const TextStyle(color: Colors.red),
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
              onPressed: () {
                if (joining != null && exit != null && joining!.isAfter(exit!)) {
                  setDialogState(
                    () => dateError =
                        'Date of joining must be on or before exit date.',
                  );
                  return;
                }
                Navigator.pop(ctx, true);
              },
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );

    if (saved != true || !mounted) return;
    try {
      final result = await ref.read(employeesRepositoryProvider).updateEmployee(
        widget.employeeId,
        {
          'dateOfJoining': joining == null ? null : _iso(joining!),
          'exitDate': exit == null ? null : _iso(exit!),
        },
      );
      await _load();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Employment dates updated')),
        );
        await showPayrollFinalizedNotice(context, result);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    }
  }

  /// Field staff may check in away from the office locations.
  Future<void> _setGeofenceExempt(bool exempt) async {
    try {
      await ref.read(employeesRepositoryProvider).updateEmployee(
        widget.employeeId,
        {'geofenceExempt': exempt},
      );
      await _load();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              exempt
                  ? 'Can now check in anywhere.'
                  : 'Must now check in at an office location.',
            ),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    }
  }

  Future<void> _editEnglishName() async {
    final nameCtrl =
        TextEditingController(text: _emp?['englishName']?.toString() ?? '');
    String? nameError;

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          title: const Text('English Name'),
          content: EnglishNameField(controller: nameCtrl, errorText: nameError),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () {
                final error = englishNameError(nameCtrl.text);
                if (error != null) {
                  setDialogState(() => nameError = error);
                  return;
                }
                Navigator.pop(ctx, true);
              },
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );

    if (saved != true || !mounted) return;
    try {
      await ref.read(employeesRepositoryProvider).updateEmployee(
        widget.employeeId,
        // Empty removes it.
        {'englishName': nameCtrl.text.trim()},
      );
      await _load();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('English name updated')),
        );
      }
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
    final salaries = (_emp?['salaryConfigs'] as List<dynamic>? ?? [])
        .cast<Map<String, dynamic>>();
    final salary = salaries.isNotEmpty ? salaries.first : null;

    return Scaffold(
      appBar: AppBar(title: const Text('Employee Details')),
      body: _isLoading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(child: Text(_error!, style: const TextStyle(color: Colors.red)))
              : ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    Card(
                      child: Column(
                        children: [
                          ListTile(
                            title: const Text('Name'),
                            subtitle: Text('${_emp?['name']}'),
                          ),
                          ListTile(
                            title: const Text('English Name'),
                            subtitle: Text('${_emp?['englishName'] ?? '--'}'),
                            trailing: IconButton(
                              tooltip: 'Edit English name',
                              icon: const Icon(Icons.edit),
                              onPressed: _editEnglishName,
                            ),
                          ),
                          ListTile(
                            title: const Text('Employee Code'),
                            subtitle: Text('${_emp?['employeeCode'] ?? _emp?['id']}'),
                          ),
                          ListTile(
                            title: const Text('Phone'),
                            subtitle: Text('${_emp?['phone']}'),
                          ),
                          ListTile(
                            title: const Text('Role & Department'),
                            subtitle: Text('${_emp?['role']} • ${_emp?['department'] ?? 'General'}'),
                          ),
                          SwitchListTile(
                            title: const Text('Can check in anywhere (field staff)'),
                            subtitle: Text(
                              _emp?['geofenceExempt'] == true
                                  ? 'Check-in is accepted at any location.'
                                  : 'Check-in is accepted only at an office location.',
                            ),
                            value: _emp?['geofenceExempt'] == true,
                            onChanged: _setGeofenceExempt,
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 12),
                    Card(
                      child: Column(
                        children: [
                          ListTile(
                            title: const Text('Employment dates'),
                            subtitle: Text(
                              'Joining: ${_dateOnly(_emp?['dateOfJoining'])} • '
                              'Exit: ${_dateOnly(_emp?['exitDate'])}',
                            ),
                            trailing: IconButton(
                              tooltip: 'Edit employment dates',
                              icon: const Icon(Icons.edit),
                              onPressed: _editEmploymentDates,
                            ),
                          ),
                        ],
                      ),
                    ),
                    if (salary != null) ...[
                      const SizedBox(height: 12),
                      Card(
                        child: ListTile(
                          title: const Text('Salary Configuration'),
                          subtitle: Text(
                            'Type: ${salary['salaryType']} • '
                            'Amount: INR ${salary['monthlySalary'] ?? salary['dailyRate']}',
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
    );
  }
}
