import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import '../../shared/widgets/status_badge.dart';
import '../hr/employees_repository.dart';
import '../payroll/payroll_labels.dart';
import 'admin_repository.dart';

class AdminUserManagementScreen extends ConsumerStatefulWidget {
  const AdminUserManagementScreen({super.key, this.currentUserId});

  final String? currentUserId;

  @override
  ConsumerState<AdminUserManagementScreen> createState() =>
      _AdminUserManagementScreenState();
}

class _AdminUserManagementScreenState
    extends ConsumerState<AdminUserManagementScreen> {
  final _searchCtrl = TextEditingController();
  bool _isLoading = true;
  bool _isSubmitting = false;
  String? _error;
  List<Map<String, dynamic>> _users = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _isLoading = true;
      _error = null;
    });
    try {
      final list = await ref
          .read(employeesRepositoryProvider)
          .listEmployees(search: _searchCtrl.text.trim());
      if (mounted) setState(() => _users = list);
    } catch (e) {
      if (mounted) setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  bool _isEnglishNameValid(String name) {
    final error = englishNameError(name);
    if (error != null && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(error)));
    }
    return error == null;
  }

  Future<void> _openCreateDialog() async {
    final nameCtrl = TextEditingController();
    final englishNameCtrl = TextEditingController();
    final phoneCtrl = TextEditingController();
    final passCtrl = TextEditingController();
    final deptCtrl = TextEditingController();
    String role = 'EMPLOYEE';

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          title: const Text('Create Employee'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: nameCtrl,
                  decoration: const InputDecoration(labelText: 'Name'),
                ),
                EnglishNameField(controller: englishNameCtrl),
                TextField(
                  controller: phoneCtrl,
                  decoration: const InputDecoration(labelText: 'Phone'),
                ),
                TextField(
                  controller: passCtrl,
                  obscureText: true,
                  decoration: const InputDecoration(labelText: 'Temp Password'),
                ),
                TextField(
                  controller: deptCtrl,
                  decoration: const InputDecoration(labelText: 'Department'),
                ),
                DropdownButtonFormField<String>(
                  initialValue: role,
                  items: ['EMPLOYEE', 'SUPERVISOR', 'HR', 'ADMIN']
                      .map((r) => DropdownMenuItem(value: r, child: Text(r)))
                      .toList(),
                  onChanged: (v) => setS(() => role = v ?? 'EMPLOYEE'),
                  decoration: const InputDecoration(labelText: 'Role'),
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
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Create'),
            ),
          ],
        ),
      ),
    );
    if (ok != true || _isSubmitting) return;

    final name = nameCtrl.text.trim();
    final phone = phoneCtrl.text.trim();
    final password = passCtrl.text;
    if (name.isEmpty || phone.isEmpty || password.length < 6) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Name, phone are required and password must be at least 6 characters.'),
          ),
        );
      }
      return;
    }

    if (!_isEnglishNameValid(englishNameCtrl.text)) return;

    setState(() => _isSubmitting = true);
    try {
      await ref.read(adminRepositoryProvider).createEmployee({
        'name': name,
        if (englishNameCtrl.text.trim().isNotEmpty)
          'englishName': englishNameCtrl.text.trim(),
        'phone': phone,
        'password': password,
        'role': role,
        if (deptCtrl.text.trim().isNotEmpty) 'department': deptCtrl.text.trim(),
      });
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Employee created successfully.')),
        );
      }
      await _load();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  Future<void> _openSalaryDialog(String employeeId) async {
    String salaryType = 'MONTHLY_FIXED';
    final amountCtrl = TextEditingController();
    final dateCtrl = TextEditingController(
      text: DateTime.now().toIso8601String().substring(0, 10),
    );

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          title: const Text('Salary Configuration'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              DropdownButtonFormField<String>(
                initialValue: salaryType,
                items: ['MONTHLY_FIXED', 'DAILY_WAGE']
                    .map((t) => DropdownMenuItem(value: t, child: Text(t)))
                    .toList(),
                onChanged: (v) => setS(() => salaryType = v ?? 'MONTHLY_FIXED'),
                decoration: const InputDecoration(labelText: 'Salary Type'),
              ),
              TextField(
                controller: amountCtrl,
                keyboardType: TextInputType.number,
                decoration: InputDecoration(
                  labelText: salaryType == 'MONTHLY_FIXED'
                      ? 'Monthly Salary'
                      : 'Daily Rate',
                ),
              ),
              TextField(
                controller: dateCtrl,
                decoration:
                    const InputDecoration(labelText: 'Effective From (YYYY-MM-DD)'),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );
    if (ok != true || _isSubmitting) return;

    final amount = double.tryParse(amountCtrl.text.trim()) ?? 0;
    final effectiveFrom = dateCtrl.text.trim();
    if (amount <= 0 || !RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(effectiveFrom)) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Enter a valid positive amount and YYYY-MM-DD date.'),
          ),
        );
      }
      return;
    }

    await _saveSalary(employeeId, {
      'salaryType': salaryType,
      if (salaryType == 'MONTHLY_FIXED') 'monthlySalary': amount,
      if (salaryType == 'DAILY_WAGE') 'dailyRate': amount,
      'effectiveFrom': effectiveFrom,
    });
  }

  Future<void> _saveSalary(String employeeId, Map<String, dynamic> payload) async {
    setState(() => _isSubmitting = true);
    var isDateTaken = false;
    try {
      final result = await ref
          .read(adminRepositoryProvider)
          .createSalaryConfig(employeeId, payload);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Salary configuration saved.')),
        );
        await showPayrollFinalizedNotice(context, result);
      }
    } catch (e) {
      isDateTaken = ApiErrorMapper.codeOf(e) == 'SALARY_DATE_TAKEN';
      if (mounted && !isDateTaken) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
    if (!isDateTaken || !mounted) return;

    final replace = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Salary Already Set'),
        content: Text(
          'There is already a salary entry from ${payload['effectiveFrom']}. '
          'Replace it with this one? The old entry is kept in the history.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Replace'),
          ),
        ],
      ),
    );
    if (replace == true && mounted) {
      await _saveSalary(employeeId, {...payload, 'replaceExisting': true});
    }
  }

  Future<void> _openEditDialog(Map<String, dynamic> u) async {
    final nameCtrl = TextEditingController(text: u['name']?.toString() ?? '');
    final englishNameCtrl =
        TextEditingController(text: u['englishName']?.toString() ?? '');
    final deptCtrl = TextEditingController(text: u['department']?.toString() ?? '');

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Edit Employee'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: nameCtrl,
                decoration: const InputDecoration(labelText: 'Name *'),
              ),
              EnglishNameField(controller: englishNameCtrl),
              TextField(
                controller: deptCtrl,
                decoration: const InputDecoration(labelText: 'Department'),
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
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Save'),
          ),
        ],
      ),
    );
    if (ok != true || _isSubmitting) return;

    final name = nameCtrl.text.trim();
    if (name.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Name cannot be empty.')),
        );
      }
      return;
    }

    if (!_isEnglishNameValid(englishNameCtrl.text)) return;

    setState(() => _isSubmitting = true);
    try {
      await ref.read(adminRepositoryProvider).updateEmployee(
        u['id'] as String,
        {
          'name': name,
          // Empty removes it.
          'englishName': englishNameCtrl.text.trim(),
          'department': deptCtrl.text.trim(),
        },
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Employee updated.')),
        );
      }
      await _load();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  Future<void> _openRoleDialog(Map<String, dynamic> u) async {
    String role = u['role']?.toString() ?? 'EMPLOYEE';
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          title: Text('Change Role (${u['name']})'),
          content: DropdownButtonFormField<String>(
            initialValue: role,
            items: ['EMPLOYEE', 'SUPERVISOR', 'HR', 'ADMIN']
                .map((r) => DropdownMenuItem(value: r, child: Text(r)))
                .toList(),
            onChanged: (v) => setS(() => role = v ?? role),
            decoration: const InputDecoration(labelText: 'Role'),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Update'),
            ),
          ],
        ),
      ),
    );
    if (ok != true || _isSubmitting) return;

    setState(() => _isSubmitting = true);
    try {
      await ref.read(adminRepositoryProvider).assignRole(u['id'] as String, role);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Role updated to $role.')),
        );
      }
      await _load();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  Future<void> _openSupervisorDialog(Map<String, dynamic> u) async {
    final supervisors = _users
        .where((s) =>
            s['id'] != u['id'] &&
            (s['isActive'] as bool? ?? true) &&
            (s['role'] == 'SUPERVISOR' || s['role'] == 'HR' || s['role'] == 'ADMIN'))
        .toList();
    if (supervisors.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('No active supervisors available.')),
        );
      }
      return;
    }

    String selectedSupId = supervisors.first['id'] as String;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          title: Text('Assign Supervisor (${u['name']})'),
          content: DropdownButtonFormField<String>(
            initialValue: selectedSupId,
            items: supervisors
                .map((s) => DropdownMenuItem(
                      value: s['id'] as String,
                      child: Text('${s['name']} (${s['role']})'),
                    ))
                .toList(),
            onChanged: (v) => setS(() => selectedSupId = v ?? selectedSupId),
            decoration: const InputDecoration(labelText: 'Supervisor'),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Assign'),
            ),
          ],
        ),
      ),
    );
    if (ok != true || _isSubmitting) return;

    setState(() => _isSubmitting = true);
    try {
      await ref
          .read(adminRepositoryProvider)
          .assignSupervisor(u['id'] as String, selectedSupId);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Supervisor assigned.')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Admin User Management')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: _openCreateDialog,
        icon: const Icon(Icons.person_add),
        label: const Text('Create User'),
      ),
      body: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          children: [
            TextField(
              controller: _searchCtrl,
              decoration: InputDecoration(
                labelText: 'Search users',
                border: const OutlineInputBorder(),
                suffixIcon: IconButton(
                  icon: const Icon(Icons.search),
                  onPressed: _load,
                ),
              ),
              onSubmitted: (_) => _load(),
            ),
            const SizedBox(height: 12),
            Expanded(
              child: _isLoading
                  ? const Center(child: CircularProgressIndicator())
                  : _error != null
                      ? Center(child: Text(_error!, style: const TextStyle(color: Colors.red)))
                      : _users.isEmpty
                          ? const Center(child: Text('No users found.'))
                          : RefreshIndicator(
                              onRefresh: _load,
                              child: ListView.builder(
                                itemCount: _users.length,
                                itemBuilder: (ctx, i) {
                                  final u = _users[i];
                                  final id = u['id'] as String;
                                  final active = u['isActive'] as bool? ?? true;
                                  final rawDeviceId = u['deviceId']?.toString();
                                  final deviceLabel = (rawDeviceId == null || rawDeviceId.isEmpty)
                                      ? 'Unbound'
                                      : 'Bound (••••${rawDeviceId.length > 4 ? rawDeviceId.substring(rawDeviceId.length - 4) : rawDeviceId})';
                                  return Card(
                                    child: ListTile(
                                      title: Text('${u['name']} (${u['role']})'),
                                      subtitle: Text('${u['employeeCode'] ?? id} • ${u['phone']}\nDevice: $deviceLabel'),
                                      isThreeLine: true,
                                      trailing: PopupMenuButton<String>(
                                        onSelected: (action) async {
                                          if (action == 'edit') {
                                            await _openEditDialog(u);
                                          } else if (action == 'role') {
                                            await _openRoleDialog(u);
                                          } else if (action == 'supervisor') {
                                            await _openSupervisorDialog(u);
                                          } else if (action == 'salary') {
                                            await _openSalaryDialog(id);
                                          } else if (action == 'reset_device') {
                                            final reasonCtrl = TextEditingController();
                                            String? reasonError;
                                            final confirmed = await showDialog<bool>(
                                              context: context,
                                              builder: (dCtx) => StatefulBuilder(
                                                builder: (dCtx, setLocal) => AlertDialog(
                                                  title: const Text('Reset Device Binding'),
                                                  content: Column(
                                                    mainAxisSize: MainAxisSize.min,
                                                    crossAxisAlignment: CrossAxisAlignment.start,
                                                    children: [
                                                      Text('Reset device binding for ${u['name']} (${u['employeeCode'] ?? id})?'),
                                                      const SizedBox(height: 12),
                                                      TextField(
                                                        controller: reasonCtrl,
                                                        decoration: InputDecoration(
                                                          labelText: 'Reason (required)',
                                                          errorText: reasonError,
                                                          border: const OutlineInputBorder(),
                                                        ),
                                                      ),
                                                    ],
                                                  ),
                                                  actions: [
                                                    TextButton(
                                                      onPressed: () => Navigator.pop(dCtx, false),
                                                      child: const Text('Cancel'),
                                                    ),
                                                    FilledButton(
                                                      onPressed: () {
                                                        if (reasonCtrl.text.trim().isEmpty) {
                                                          setLocal(() => reasonError = 'Reason is required.');
                                                          return;
                                                        }
                                                        Navigator.pop(dCtx, true);
                                                      },
                                                      child: const Text('Reset'),
                                                    ),
                                                  ],
                                                ),
                                              ),
                                            );
                                            final reason = reasonCtrl.text.trim();
                                            reasonCtrl.dispose();
                                            if (confirmed == true) {
                                              try {
                                                await ref
                                                    .read(adminRepositoryProvider)
                                                    .resetDeviceBinding(id, reason);
                                                if (context.mounted) {
                                                  ScaffoldMessenger.of(context).showSnackBar(
                                                    const SnackBar(content: Text('Device binding reset successfully.')),
                                                  );
                                                }
                                                await _load();
                                              } catch (e) {
                                                if (context.mounted) {
                                                  ScaffoldMessenger.of(context).showSnackBar(
                                                    SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
                                                  );
                                                }
                                              }
                                            }
                                            } else if (action == 'toggle') {
                                            if (_isSubmitting) return;
                                            setState(() => _isSubmitting = true);
                                            try {
                                              await ref
                                                  .read(adminRepositoryProvider)
                                                  .updateEmployee(id, {'isActive': !active});
                                              if (context.mounted) {
                                                ScaffoldMessenger.of(context).showSnackBar(
                                                  SnackBar(
                                                    content: Text(!active ? 'Employee activated.' : 'Employee deactivated.'),
                                                  ),
                                                );
                                              }
                                              await _load();
                                            } catch (e) {
                                              if (context.mounted) {
                                                ScaffoldMessenger.of(context).showSnackBar(
                                                  SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
                                                );
                                              }
                                            } finally {
                                              if (mounted) setState(() => _isSubmitting = false);
                                            }
                                          }
                                        },
                                        itemBuilder: (_) => [
                                          const PopupMenuItem(
                                            value: 'edit',
                                            child: Text('Edit Employee'),
                                          ),
                                          if (id != widget.currentUserId)
                                            const PopupMenuItem(
                                              value: 'role',
                                              child: Text('Change Role'),
                                            ),
                                          const PopupMenuItem(
                                            value: 'supervisor',
                                            child: Text('Assign Supervisor'),
                                          ),
                                          const PopupMenuItem(
                                            value: 'salary',
                                            child: Text('Configure Salary'),
                                          ),
                                          if (id != widget.currentUserId)
                                            const PopupMenuItem(
                                              value: 'reset_device',
                                              child: Text('Reset Device Binding'),
                                            ),
                                          PopupMenuItem(
                                            value: 'toggle',
                                            child: Text(active ? 'Deactivate' : 'Activate'),
                                          ),
                                        ],
                                        child: StatusBadge(
                                          status: active ? 'ACTIVE' : 'INACTIVE',
                                        ),
                                      ),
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
