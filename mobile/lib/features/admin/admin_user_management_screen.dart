import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import '../../shared/widgets/password_field.dart';
import '../../shared/widgets/status_badge.dart';
import '../auth/auth_repository.dart';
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
  bool _isLoadingMore = false;
  bool _isSubmitting = false;
  String? _error;
  List<Map<String, dynamic>> _users = [];
  int _page = 1;
  int _totalPages = 1;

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

  Future<EmployeePage> _getPage(int page) =>
      ref.read(employeesRepositoryProvider).listEmployees(
            search: _searchCtrl.text.trim(),
            page: page,
          );

  Future<void> _load() async {
    setState(() {
      _isLoading = true;
      _error = null;
    });
    try {
      final page = await _getPage(1);
      if (mounted) {
        setState(() {
          _users = page.items;
          _totalPages = page.totalPages;
          _page = 1;
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> _loadMore() async {
    if (_isLoadingMore) return;
    setState(() => _isLoadingMore = true);
    try {
      final page = await _getPage(_page + 1);
      if (!mounted) return;
      setState(() {
        final known = _users.map((u) => u['id']).toSet();
        _users = [..._users, ...page.items.where((u) => !known.contains(u['id']))];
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

  void _tell(String message) {
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
    }
  }

  bool _isEnglishNameValid(String name) {
    final error = englishNameError(name);
    if (error != null) _tell(error);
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
                const SizedBox(height: 8),
                PasswordField(
                  controller: passCtrl,
                  labelText: 'Temp Password (min $minPasswordLength characters)',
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
    if (name.isEmpty || phone.isEmpty) {
      _tell('Name and phone are required.');
      return;
    }
    final passwordError = passwordLengthError(password);
    if (passwordError != null) {
      _tell(passwordError);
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
      _tell('Employee created successfully.');
      await _load();
    } catch (e) {
      _tell(ApiErrorMapper.toFriendlyMessage(e));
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
      _tell('Enter a valid positive amount and YYYY-MM-DD date.');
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
        _tell('Salary configuration saved.');
        await showPayrollFinalizedNotice(context, result);
      }
    } catch (e) {
      isDateTaken = ApiErrorMapper.codeOf(e) == 'SALARY_DATE_TAKEN';
      if (!isDateTaken) _tell(ApiErrorMapper.toFriendlyMessage(e));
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
    var geofenceExempt = u['geofenceExempt'] == true;

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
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
                const SizedBox(height: 8),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Can check in anywhere (field staff)'),
                  value: geofenceExempt,
                  onChanged: (v) => setS(() => geofenceExempt = v),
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
      ),
    );
    if (ok != true || _isSubmitting) return;

    final name = nameCtrl.text.trim();
    if (name.isEmpty) {
      _tell('Name cannot be empty.');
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
          'geofenceExempt': geofenceExempt,
        },
      );
      _tell('Employee updated.');
      await _load();
    } catch (e) {
      _tell(ApiErrorMapper.toFriendlyMessage(e));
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
      _tell('Role updated to $role.');
      await _load();
    } catch (e) {
      _tell(ApiErrorMapper.toFriendlyMessage(e));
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
      _tell('No active supervisors available.');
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
      _tell('Supervisor assigned.');
    } catch (e) {
      _tell(ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  /// Sets a temporary password that the admin tells the employee in person.
  Future<void> _openResetPasswordDialog(Map<String, dynamic> u) async {
    final passCtrl = TextEditingController();
    String? passError;

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setS) => AlertDialog(
          title: Text('Reset Password (${u['name']})'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Choose a temporary password and tell it to the employee in '
                'person. They can change it in the app under My Profile.',
              ),
              const SizedBox(height: 12),
              PasswordField(
                controller: passCtrl,
                labelText: 'Temporary password (min $minPasswordLength characters)',
                errorText: passError,
                autofocus: true,
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () {
                final error = passwordLengthError(passCtrl.text);
                if (error != null) {
                  setS(() => passError = error);
                  return;
                }
                Navigator.pop(ctx, true);
              },
              child: const Text('Reset'),
            ),
          ],
        ),
      ),
    );
    if (ok != true || _isSubmitting) return;

    setState(() => _isSubmitting = true);
    try {
      await ref.read(adminRepositoryProvider).resetPassword(
            phone: u['phone'].toString(),
            newPassword: passCtrl.text,
          );
      _tell('Password reset. Share the new password with ${u['name']} in person.');
    } catch (e) {
      _tell(ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  Future<void> _toggleActive(Map<String, dynamic> u) async {
    if (_isSubmitting) return;
    final active = u['isActive'] as bool? ?? true;
    if (active) {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Deactivate Employee'),
          content: Text(
            'Deactivate ${u['name']}? They will be signed out and can no longer check in.',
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
      if (confirmed != true || !mounted) return;
    }

    setState(() => _isSubmitting = true);
    try {
      await ref
          .read(adminRepositoryProvider)
          .updateEmployee(u['id'] as String, {'isActive': !active});
      _tell(active ? 'Employee deactivated.' : 'Employee activated.');
      await _load();
    } catch (e) {
      _tell(ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  Future<void> _resetDeviceBinding(Map<String, dynamic> u) async {
    final id = u['id'] as String;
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
    if (confirmed != true) return;
    try {
      await ref.read(adminRepositoryProvider).resetDeviceBinding(id, reason);
      _tell('Device binding reset successfully.');
      await _load();
    } catch (e) {
      _tell(ApiErrorMapper.toFriendlyMessage(e));
    }
  }

  Widget _buildUser(Map<String, dynamic> u) {
    final id = u['id'] as String;
    final isSelf = id == widget.currentUserId;
    final active = u['isActive'] as bool? ?? true;
    final rawDeviceId = u['deviceId']?.toString();
    final deviceLabel = (rawDeviceId == null || rawDeviceId.isEmpty)
        ? 'Unbound'
        : 'Bound (••••${rawDeviceId.length > 4 ? rawDeviceId.substring(rawDeviceId.length - 4) : rawDeviceId})';
    final fieldStaff = u['geofenceExempt'] == true ? ' • Field staff' : '';
    return Card(
      child: ListTile(
        title: Text('${u['name']} (${u['role']})'),
        subtitle: Text(
          '${u['employeeCode'] ?? id} • ${u['phone']}\nDevice: $deviceLabel$fieldStaff',
        ),
        isThreeLine: true,
        trailing: PopupMenuButton<String>(
          onSelected: (action) async {
            switch (action) {
              case 'edit':
                await _openEditDialog(u);
              case 'role':
                await _openRoleDialog(u);
              case 'supervisor':
                await _openSupervisorDialog(u);
              case 'salary':
                await _openSalaryDialog(id);
              case 'reset_password':
                await _openResetPasswordDialog(u);
              case 'reset_device':
                await _resetDeviceBinding(u);
              case 'toggle':
                await _toggleActive(u);
            }
          },
          itemBuilder: (_) => [
            const PopupMenuItem(
              value: 'edit',
              child: Text('Edit Employee'),
            ),
            if (!isSelf)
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
            // Admins change their own password under My Profile, and cannot
            // lock themselves out.
            if (!isSelf)
              const PopupMenuItem(
                value: 'reset_password',
                child: Text('Reset Password'),
              ),
            if (!isSelf)
              const PopupMenuItem(
                value: 'reset_device',
                child: Text('Reset Device Binding'),
              ),
            if (!isSelf)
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
  }

  @override
  Widget build(BuildContext context) {
    final hasMore = _page < _totalPages;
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
                                itemCount: _users.length + (hasMore ? 1 : 0),
                                itemBuilder: (ctx, i) {
                                  if (i == _users.length) {
                                    return Center(
                                      child: TextButton(
                                        onPressed: _isLoadingMore ? null : _loadMore,
                                        child: Text(
                                          _isLoadingMore ? 'Loading...' : 'Show More',
                                        ),
                                      ),
                                    );
                                  }
                                  return _buildUser(_users[i]);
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
