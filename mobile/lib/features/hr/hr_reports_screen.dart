import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/dio_client.dart';

class HrReportsScreen extends ConsumerStatefulWidget {
  const HrReportsScreen({super.key});

  @override
  ConsumerState<HrReportsScreen> createState() => _HrReportsScreenState();
}

class _HrReportsScreenState extends ConsumerState<HrReportsScreen> {
  bool _isLoading = true;
  String? _error;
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
      final res = await ref
          .read(dioClientProvider)
          .get<Map<String, dynamic>>('/reports/daily');
      if (mounted) {
        setState(() => _summary = res.data?['data'] as Map<String, dynamic>?);
      }
    } catch (e) {
      if (mounted) setState(() => _error = 'Failed to load daily report: $e');
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('HR Daily Summary')),
      body: _isLoading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(child: Text(_error!, style: const TextStyle(color: Colors.red)))
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView(
                    padding: const EdgeInsets.all(16),
                    children: [
                      _MetricTile(
                        'Total Employees',
                        _summary?['totalEmployees'],
                        onTap: () => _openDetails('totalEmployees', 'Total Employees'),
                      ),
                      _MetricTile(
                        'Present Today',
                        _summary?['presentToday'],
                        onTap: () => _openDetails('presentToday', 'Present Today'),
                      ),
                      _MetricTile(
                        'Late Today',
                        _summary?['lateToday'],
                        onTap: () => _openDetails('lateToday', 'Late Today'),
                      ),
                      _MetricTile(
                        'Absent Today',
                        _summary?['absentToday'],
                        onTap: () => _openDetails('absentToday', 'Absent Today'),
                      ),
                      _MetricTile(
                        'Currently Checked In',
                        _summary?['checkedInNow'],
                        onTap: () => _openDetails('checkedInNow', 'Currently Checked In'),
                      ),
                      _MetricTile(
                        'Checked Out Today',
                        _summary?['checkedOutToday'],
                        onTap: () => _openDetails('checkedOutToday', 'Checked Out Today'),
                      ),
                      _MetricTile(
                        'Pending Leaves',
                        _summary?['pendingLeaves'],
                        onTap: () => _openDetails('pendingLeaves', 'Pending Leaves'),
                      ),
                    ],
                  ),
                ),
    );
  }

  Future<void> _openDetails(String category, String title) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => _HrSummaryDetailScreen(
          category: category,
          title: title,
          date: _summary?['date'] as String?,
        ),
      ),
    );
    _load();
  }
}

class _MetricTile extends StatelessWidget {
  const _MetricTile(this.label, this.value, {this.onTap});
  final String label;
  final Object? value;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: ListTile(
        title: Text(label),
        trailing: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              '${value ?? 0}',
              style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
            ),
            const SizedBox(width: 8),
            const Icon(Icons.chevron_right),
          ],
        ),
        onTap: onTap,
      ),
    );
  }
}

class _HrSummaryDetailScreen extends ConsumerStatefulWidget {
  const _HrSummaryDetailScreen({
    required this.category,
    required this.title,
    this.date,
  });

  final String category;
  final String title;
  final String? date;

  @override
  ConsumerState<_HrSummaryDetailScreen> createState() =>
      _HrSummaryDetailScreenState();
}

class _HrSummaryDetailScreenState
    extends ConsumerState<_HrSummaryDetailScreen> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _items = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await ref.read(dioClientProvider).get<Map<String, dynamic>>(
        '/reports/daily/details',
        queryParameters: {
          'category': widget.category,
          if (widget.date != null) 'date': widget.date,
        },
      );
      final data = res.data?['data'] as Map<String, dynamic>?;
      final raw = (data?['items'] as List<dynamic>?) ?? const [];
      if (mounted) {
        setState(() {
          _items = raw.map((e) => Map<String, dynamic>.from(e as Map)).toList();
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = 'Failed to load details: $e');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _leaveAction(String leaveId, String action) async {
    try {
      await ref.read(dioClientProvider).patch<Map<String, dynamic>>(
        '/leaves/$leaveId/$action',
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Leave ${action}d successfully')),
        );
      }
      await _load();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Action failed: $e')),
        );
      }
    }
  }

  String _fmtTime(dynamic iso) {
    if (iso == null) return '--';
    final dt = DateTime.tryParse(iso.toString());
    if (dt == null) return iso.toString();
    final ist = dt.toUtc().add(const Duration(hours: 5, minutes: 30));
    final h = ist.hour.toString().padLeft(2, '0');
    final m = ist.minute.toString().padLeft(2, '0');
    return '$h:$m';
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(widget.title)),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(child: Text(_error!, style: const TextStyle(color: Colors.red)))
              : _items.isEmpty
                  ? const Center(child: Text('No records found.'))
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: ListView.builder(
                        padding: const EdgeInsets.all(16),
                        itemCount: _items.length,
                        itemBuilder: (ctx, i) {
                          final item = _items[i];
                          final name = item['name'] ?? 'Unknown';
                          final code = item['employeeCode'] ?? '--';
                          return Card(
                            child: ListTile(
                              title: Text('$name ($code)'),
                              subtitle: Text(_buildSubtitle(item)),
                              trailing: widget.category == 'pendingLeaves'
                                  ? Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        IconButton(
                                          icon: const Icon(Icons.check_circle, color: Colors.green),
                                          tooltip: 'Approve',
                                          onPressed: () => _leaveAction(item['id'].toString(), 'approve'),
                                        ),
                                        IconButton(
                                          icon: const Icon(Icons.cancel, color: Colors.red),
                                          tooltip: 'Reject',
                                          onPressed: () => _leaveAction(item['id'].toString(), 'reject'),
                                        ),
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

  String _buildSubtitle(Map<String, dynamic> item) {
    switch (widget.category) {
      case 'totalEmployees':
        final dept = item['department'] ?? '--';
        final desig = item['designation'] ?? '--';
        final active = item['isActive'] == true ? 'Active' : 'Inactive';
        return '$dept • $desig • $active';
      case 'presentToday':
      case 'checkedInNow':
        return 'In: ${_fmtTime(item['checkInAt'])} • ${item['status'] ?? '--'}';
      case 'lateToday':
        return 'In: ${_fmtTime(item['checkInAt'])} • Late: ${item['lateMinutes'] ?? 0}m';
      case 'absentToday':
        return 'Shift: ${item['shiftName'] ?? 'Unassigned'} • ${item['status'] ?? 'ABSENT'}';
      case 'checkedOutToday':
        return 'In: ${_fmtTime(item['checkInAt'])} • Out: ${_fmtTime(item['checkOutAt'])} • ${item['workingMinutes'] ?? 0}m';
      case 'pendingLeaves':
        final start = (item['startDate']?.toString() ?? '').split('T').first;
        final end = (item['endDate']?.toString() ?? '').split('T').first;
        return '${item['leaveType'] ?? '--'} • $start to $end (${item['totalDays'] ?? 0}d)';
      default:
        return '';
    }
  }
}
