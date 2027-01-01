import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import '../../shared/widgets/status_badge.dart';
import 'apply_leave_screen.dart';
import 'leave_details_screen.dart';
import 'leave_labels.dart';
import 'leaves_repository.dart';

enum LeaveView {
  own('My Leave'),
  team('Team Leave'),
  company('Leave Requests');

  const LeaveView(this.title);

  final String title;
}

/// The leave of one person, of a supervisor's team, or of the whole company.
class LeavesDashboardScreen extends ConsumerStatefulWidget {
  const LeavesDashboardScreen({
    super.key,
    required this.currentUserId,
    required this.currentUserRole,
    required this.view,
  });

  final String currentUserId;
  final String currentUserRole;
  final LeaveView view;

  @override
  ConsumerState<LeavesDashboardScreen> createState() =>
      _LeavesDashboardScreenState();
}

class _LeavesDashboardScreenState extends ConsumerState<LeavesDashboardScreen> {
  static const _cancelRequests = 'CANCEL_REQUESTED';

  bool _isLoading = true;
  bool _isLoadingMore = false;
  String? _error;
  List<Map<String, dynamic>> _balances = [];
  List<Map<String, dynamic>> _leaves = [];
  int _total = 0;
  int _page = 1;
  int _requests = 0;
  late String? _filter = widget.view == LeaveView.company ? 'PENDING' : null;

  bool get _isOwn => widget.view == LeaveView.own;

  @override
  void initState() {
    super.initState();
    _loadData();
  }

  Future<ListPage> _getPage(int page) =>
      ref.read(leavesRepositoryProvider).getLeaves(
            employeeId: _isOwn ? widget.currentUserId : null,
            status: _filter == _cancelRequests ? null : _filter,
            cancelRequested: _filter == _cancelRequests,
            page: page,
          );

  Future<void> _loadData() async {
    if (!mounted) return;
    final request = ++_requests;
    setState(() {
      _isLoading = true;
      _error = null;
    });
    try {
      final balances = _isOwn
          ? await ref
              .read(leavesRepositoryProvider)
              .getBalances(widget.currentUserId, DateTime.now().year)
          : <Map<String, dynamic>>[];
      final page = await _getPage(1);
      // Another filter may have been chosen in the meantime.
      if (!mounted || request != _requests) return;
      setState(() {
        _balances = balances;
        _leaves = page.items;
        _total = page.total;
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
      final page = await _getPage(_page + 1);
      if (!mounted || request != _requests) return;
      setState(() {
        final known = _leaves.map((l) => l['id']).toSet();
        _leaves = [
          ..._leaves,
          ...page.items.where((l) => !known.contains(l['id']))
        ];
        _total = page.total;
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

  Future<void> _apply() async {
    final submitted = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (_) => const ApplyLeaveScreen()),
    );
    if (submitted == true && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Leave request sent.')),
      );
      await _loadData();
    }
  }

  Future<void> _open(String leaveId) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => LeaveDetailsScreen(
          leaveId: leaveId,
          currentUserId: widget.currentUserId,
          currentUserRole: widget.currentUserRole,
          onUpdated: _loadData,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(widget.view.title)),
      floatingActionButton: _isOwn
          ? FloatingActionButton.extended(
              onPressed: _apply,
              icon: const Icon(Icons.add),
              label: const Text('Apply Leave'),
            )
          : null,
      body: Column(
        children: [
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
            child: Row(
              spacing: 8,
              children: [
                for (final entry in <String?, String>{
                  null: 'All',
                  'PENDING': 'Pending',
                  if (widget.view == LeaveView.company)
                    _cancelRequests: 'Asked to Cancel',
                  'APPROVED': 'Approved',
                  'REJECTED': 'Rejected',
                  'CANCELLED': 'Cancelled',
                }.entries)
                  FilterChip(
                    label: Text(entry.value),
                    selected: _filter == entry.key,
                    onSelected: (_) {
                      _filter = entry.key;
                      _loadData();
                    },
                  ),
              ],
            ),
          ),
          Expanded(child: _buildBody()),
        ],
      ),
    );
  }

  Widget _buildBody() {
    if (_isLoading) return const Center(child: CircularProgressIndicator());
    if (_error != null) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(_error!, style: const TextStyle(color: Colors.red)),
            const SizedBox(height: 8),
            FilledButton(onPressed: _loadData, child: const Text('Retry')),
          ],
        ),
      );
    }
    if (!_isOwn && _leaves.isEmpty) {
      return const Center(child: Text('No leave requests found.'));
    }
    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView(
        // The last request must not hide behind the button.
        padding: EdgeInsets.fromLTRB(16, 12, 16, _isOwn ? 88 : 16),
        children: [
          if (_isOwn) ...[
            Text(
              'Leave Balances ${DateTime.now().year}',
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 8),
            for (final balance in _balances) _buildBalance(balance),
            const SizedBox(height: 16),
            const Text(
              'Leave Requests',
              style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 8),
          ],
          if (_leaves.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 24),
              child: Center(child: Text('No leave requests found.')),
            ),
          for (final leave in _leaves) _buildLeave(leave),
          if (_leaves.length < _total)
            Center(
              child: TextButton(
                onPressed: _isLoadingMore ? null : _loadMore,
                child: Text(_isLoadingMore ? 'Loading...' : 'Show More'),
              ),
            ),
        ],
      ),
    );
  }

  Widget _buildBalance(Map<String, dynamic> balance) {
    final isSet = balance['isSet'] == true;
    final pending = balance['pending'] as num? ?? 0;
    return Card(
      child: ListTile(
        title: Text(leaveTypeName(balance['leaveType'])),
        subtitle: Text(
          isSet
              ? 'Used ${dayCount(balance['used'])} of ${daysText(balance['totalAllowed'])}'
                  '${pending > 0 ? ' • ${dayCount(pending)} waiting for approval' : ''}'
              : 'HR has not set this up yet.',
        ),
        trailing: isSet ? Text('${daysText(balance['available'])} left') : null,
      ),
    );
  }

  Widget _buildLeave(Map<String, dynamic> leave) {
    final asksToCancel =
        leave['status'] == 'APPROVED' && leave['cancelRequestedAt'] != null;
    final details = [
      if (!_isOwn) leaveTypeName(leave['type']),
      leavePeriod(leave),
      if (asksToCancel) 'Asked to Cancel',
      if (leave['reason'] != null) leave['reason'],
    ];
    return Card(
      child: ListTile(
        isThreeLine: details.length > 1,
        title: Text(
          _isOwn
              ? leaveTypeName(leave['type'])
              : personName(leave['employee'] as Map<String, dynamic>?),
        ),
        // A long reason is complete in the details.
        subtitle: Text(
          details.join('\n'),
          maxLines: 5,
          overflow: TextOverflow.ellipsis,
        ),
        trailing: StatusBadge(status: leave['status'] as String),
        onTap: () => _open(leave['id'] as String),
      ),
    );
  }
}
