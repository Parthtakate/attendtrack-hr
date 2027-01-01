import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import '../../shared/widgets/status_badge.dart';
import 'employees_repository.dart';
import 'hr_employee_details_screen.dart';

class HrEmployeeListScreen extends ConsumerStatefulWidget {
  const HrEmployeeListScreen({super.key});

  @override
  ConsumerState<HrEmployeeListScreen> createState() =>
      _HrEmployeeListScreenState();
}

class _HrEmployeeListScreenState extends ConsumerState<HrEmployeeListScreen> {
  final _searchCtrl = TextEditingController();
  bool _isLoading = true;
  String? _error;
  List<Map<String, dynamic>> _employees = [];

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
      if (mounted) setState(() => _employees = list);
    } catch (e) {
      if (mounted) setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Employees')),
      body: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          children: [
            TextField(
              controller: _searchCtrl,
              decoration: InputDecoration(
                labelText: 'Search by name, code, or phone',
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
                      ? Center(
                          child: Text(
                            _error!,
                            style: const TextStyle(color: Colors.red),
                          ),
                        )
                      : _employees.isEmpty
                          ? const Center(child: Text('No employees found.'))
                          : RefreshIndicator(
                              onRefresh: _load,
                              child: ListView.builder(
                                itemCount: _employees.length,
                                itemBuilder: (ctx, i) {
                                  final emp = _employees[i];
                                  final active = emp['isActive'] as bool? ?? true;
                                  return Card(
                                    child: ListTile(
                                      leading: const CircleAvatar(
                                        child: Icon(Icons.person),
                                      ),
                                      title: Text(emp['name'] as String? ?? ''),
                                      subtitle: Text(
                                        '${emp['employeeCode'] ?? emp['id']} • '
                                        '${emp['department'] ?? 'General'} • ${emp['role']}',
                                      ),
                                      trailing: StatusBadge(
                                        status: active ? 'ACTIVE' : 'INACTIVE',
                                      ),
                                      onTap: () => Navigator.push(
                                        context,
                                        MaterialPageRoute(
                                          builder: (_) => HrEmployeeDetailsScreen(
                                            employeeId: emp['id'] as String,
                                          ),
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
