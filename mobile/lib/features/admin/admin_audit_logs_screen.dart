import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import 'admin_repository.dart';

class AdminAuditLogsScreen extends ConsumerStatefulWidget {
  const AdminAuditLogsScreen({super.key});

  @override
  ConsumerState<AdminAuditLogsScreen> createState() =>
      _AdminAuditLogsScreenState();
}

class _AdminAuditLogsScreenState extends ConsumerState<AdminAuditLogsScreen> {
  bool _isLoading = true;
  String? _error;
  List<Map<String, dynamic>> _logs = [];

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
      final list = await ref.read(adminRepositoryProvider).getAuditLogs();
      if (mounted) setState(() => _logs = list);
    } catch (e) {
      if (mounted) setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Audit Logs')),
      body: _isLoading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(child: Text(_error!, style: const TextStyle(color: Colors.red)))
              : _logs.isEmpty
                  ? const Center(child: Text('No audit logs found.'))
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: ListView.builder(
                        padding: const EdgeInsets.all(16),
                        itemCount: _logs.length,
                        itemBuilder: (ctx, i) {
                          final log = _logs[i];
                          final actor = log['actor'] as Map<String, dynamic>?;
                          final actorDisplay = actor != null
                              ? '${actor['name'] ?? 'Unknown User'} (${actor['employeeCode'] ?? '--'}) — ${actor['role'] ?? log['role'] ?? '--'}'
                              : 'Unknown User — ${log['role'] ?? '--'}';
                          final desc = log['description'] as String?;
                          String fmtIst(dynamic iso) {
                            if (iso == null) return '--';
                            final dt = DateTime.tryParse(iso.toString());
                            if (dt == null) return iso.toString();
                            final ist = dt.toUtc().add(const Duration(hours: 5, minutes: 30));
                            final y = ist.year.toString().padLeft(4, '0');
                            final m = ist.month.toString().padLeft(2, '0');
                            final d = ist.day.toString().padLeft(2, '0');
                            final hh = ist.hour.toString().padLeft(2, '0');
                            final mm = ist.minute.toString().padLeft(2, '0');
                            return '$y-$m-$d $hh:$mm IST';
                          }
                          return Card(
                            child: ListTile(
                              title: Text('${log['module']} • ${log['action']}'),
                              subtitle: Text(
                                'Actor: $actorDisplay\n'
                                '${desc != null && desc.isNotEmpty ? '$desc\n' : ''}'
                                'Time: ${fmtIst(log['createdAt'])}',
                              ),
                              isThreeLine: true,
                            ),
                          );
                        },
                      ),
                    ),
    );
  }
}
