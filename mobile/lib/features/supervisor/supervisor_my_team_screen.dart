import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import '../../core/network/dio_client.dart';
import '../../shared/widgets/status_badge.dart';
import '../hr/employees_repository.dart';

class SupervisorMyTeamScreen extends ConsumerStatefulWidget {
  const SupervisorMyTeamScreen({super.key});

  @override
  ConsumerState<SupervisorMyTeamScreen> createState() =>
      _SupervisorMyTeamScreenState();
}

class _SupervisorMyTeamScreenState
    extends ConsumerState<SupervisorMyTeamScreen> {
  bool _isLoading = true;
  bool _isLoadingMore = false;
  String? _error;
  List<Map<String, dynamic>> _team = [];
  int _page = 1;
  int _totalPages = 1;
  Map<String, dynamic>? _summary;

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
      final results = await Future.wait<Object>([
        ref.read(employeesRepositoryProvider).listEmployees(),
        ref
            .read(dioClientProvider)
            .get<Map<String, dynamic>>('/reports/supervisor-summary'),
      ]);
      final page = results[0] as EmployeePage;
      final summaryRes = (results[1] as dynamic).data?['data'] as Map<String, dynamic>?;
      if (mounted) {
        setState(() {
          _team = page.items;
          _totalPages = page.totalPages;
          _page = 1;
          _summary = summaryRes;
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
      final page = await ref
          .read(employeesRepositoryProvider)
          .listEmployees(page: _page + 1);
      if (!mounted) return;
      setState(() {
        final known = _team.map((m) => m['id']).toSet();
        _team = [..._team, ...page.items.where((m) => !known.contains(m['id']))];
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

  Widget _buildSummaryCard(Map<String, dynamic> s) {
    final items = [
      ('Assigned', '${s['totalAssignedEmployees'] ?? 0}'),
      ('Present', '${s['presentToday'] ?? 0}'),
      ('Half-Day', '${s['halfDayToday'] ?? 0}'),
      ('Absent', '${s['absentToday'] ?? 0}'),
      ('On Leave', '${s['onLeaveToday'] ?? 0}'),
      ('Not Checked In', '${s['notCheckedIn'] ?? 0}'),
      ('Checked Out', '${s['checkedOut'] ?? 0}'),
      ('Pending Visits', '${s['pendingFieldVisits'] ?? 0}'),
    ];
    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Wrap(
          spacing: 12,
          runSpacing: 8,
          children: items
              .map(
                (e) => Chip(
                  label: Text('${e.$1}: ${e.$2}'),
                ),
              )
              .toList(),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final hasMore = _page < _totalPages;
    return Scaffold(
      appBar: AppBar(title: const Text('My Team')),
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
              : _team.isEmpty
                  ? const Center(child: Text('No team members assigned.'))
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: ListView(
                        padding: const EdgeInsets.all(16),
                        children: [
                          if (_summary != null) _buildSummaryCard(_summary!),
                          for (final m in _team)
                            Card(
                              child: ListTile(
                                leading: const CircleAvatar(
                                  child: Icon(Icons.person),
                                ),
                                title: Text(m['name'] as String? ?? ''),
                                subtitle: Text(
                                  '${m['employeeCode'] ?? m['id']} • '
                                  '${m['department'] ?? 'Field'}',
                                ),
                                trailing: StatusBadge(
                                  status: (m['isActive'] as bool? ?? true)
                                      ? 'ACTIVE'
                                      : 'INACTIVE',
                                ),
                              ),
                            ),
                          if (hasMore)
                            Center(
                              child: TextButton(
                                onPressed: _isLoadingMore ? null : _loadMore,
                                child: Text(
                                  _isLoadingMore ? 'Loading...' : 'Show More',
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
    );
  }
}
