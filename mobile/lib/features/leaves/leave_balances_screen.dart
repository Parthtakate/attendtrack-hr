import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import 'leave_labels.dart';
import 'leaves_repository.dart';

/// Where HR sees and sets how many days of leave everyone has.
class LeaveBalancesScreen extends ConsumerStatefulWidget {
  const LeaveBalancesScreen({super.key, required this.currentUserId});

  final String currentUserId;

  @override
  ConsumerState<LeaveBalancesScreen> createState() =>
      _LeaveBalancesScreenState();
}

class _LeaveBalancesScreenState extends ConsumerState<LeaveBalancesScreen> {
  final _searchCtrl = TextEditingController();
  int _year = DateTime.now().year;
  bool _isLoading = true;
  bool _isLoadingMore = false;
  bool _isSubmitting = false;
  String? _error;
  List<Map<String, dynamic>> _people = [];
  int _total = 0;
  int _page = 1;
  int _requests = 0;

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

  Future<ListPage> _getPage(int page) =>
      ref.read(leavesRepositoryProvider).listBalances(
            year: _year,
            search: _searchCtrl.text.trim(),
            page: page,
          );

  Future<void> _load() async {
    final request = ++_requests;
    setState(() {
      _isLoading = true;
      _error = null;
    });
    try {
      final page = await _getPage(1);
      if (!mounted || request != _requests) return;
      setState(() {
        _people = page.items;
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
        _people = [..._people, ...page.items];
        _total = page.total;
        _page++;
      });
    } catch (e) {
      _tell(ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isLoadingMore = false);
    }
  }

  void _tell(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(message)));
  }

  /// Asks for the days per leave type and returns only what was filled in or changed.
  Future<Map<String, num>?> _askDays({
    required String title,
    required String message,
    Map<String, num> current = const {},
  }) {
    final controllers = {
      for (final type in paidLeaveTypes)
        type: TextEditingController(
          text: current[type] == null ? '' : dayCount(current[type]),
        ),
    };
    String? inputError;
    return showDialog<Map<String, num>>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          title: Text(title),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(message),
                for (final type in paidLeaveTypes) ...[
                  const SizedBox(height: 8),
                  TextField(
                    controller: controllers[type],
                    keyboardType:
                        const TextInputType.numberWithOptions(decimal: true),
                    decoration: InputDecoration(
                      labelText: '${leaveTypeName(type)} (days in $_year)',
                    ),
                  ),
                ],
                if (inputError != null) ...[
                  const SizedBox(height: 8),
                  Text(inputError!, style: const TextStyle(color: Colors.red)),
                ],
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () {
                final days = <String, num>{};
                for (final MapEntry(key: type, value: controller)
                    in controllers.entries) {
                  final text = controller.text.trim();
                  if (text.isEmpty) continue;
                  final value = num.tryParse(text);
                  if (value == null ||
                      value < 0 ||
                      value > 366 ||
                      value * 2 % 1 != 0) {
                    setDialogState(
                      () => inputError =
                          'Enter whole or half days, for example 12 or 7.5.',
                    );
                    return;
                  }
                  if (value != current[type]) days[type] = value;
                }
                if (days.isEmpty) {
                  setDialogState(() => inputError = 'Nothing was changed.');
                  return;
                }
                Navigator.pop(ctx, days);
              },
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _save(
      Future<String> Function(LeavesRepository repo) save) async {
    if (_isSubmitting) return;
    setState(() => _isSubmitting = true);
    try {
      _tell(await save(ref.read(leavesRepositoryProvider)));
    } catch (e) {
      _tell(ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
    // Also after an error, because one of the leave types may have been saved.
    if (mounted) await _load();
  }

  Future<void> _setFor(Map<String, dynamic> person) async {
    final year = _year;
    final days = await _askDays(
      title: 'Leave for ${person['name']}',
      message: 'How many days in $year, including the days already used?',
      current: {
        for (final b in _balancesOf(person))
          if (b['isSet'] == true)
            b['leaveType'] as String: b['totalAllowed'] as num,
      },
    );
    if (days == null) return;
    await _save((repo) async {
      for (final MapEntry(key: type, value: value) in days.entries) {
        await repo.setAllowance(
          employeeId: person['id'] as String,
          leaveType: type,
          year: year,
          totalAllowed: value,
        );
      }
      return 'Leave balance saved.';
    });
  }

  Future<void> _setForEveryone() async {
    final year = _year;
    final days = await _askDays(
      title: 'Leave for All Employees',
      message: 'Only employees without a balance for $year get these days. '
          'Leave a field empty to skip it.',
    );
    if (days == null) return;
    await _save((repo) async {
      final results = <String>[];
      for (final MapEntry(key: type, value: value) in days.entries) {
        final changed = await repo.setAllowanceForEveryone(
          leaveType: type,
          year: year,
          totalAllowed: value,
        );
        results.add('${leaveTypeName(type)}: $changed');
      }
      return 'Employees updated. ${results.join(', ')}.';
    });
  }

  List<Map<String, dynamic>> _balancesOf(Map<String, dynamic> person) =>
      (person['balances'] as List<dynamic>).cast<Map<String, dynamic>>();

  @override
  Widget build(BuildContext context) {
    final thisYear = DateTime.now().year;
    return Scaffold(
      appBar: AppBar(title: const Text('Leave Balances')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: _isSubmitting ? null : _setForEveryone,
        icon: const Icon(Icons.group_add),
        label: Text(_isSubmitting ? 'Saving...' : 'Set for All'),
      ),
      body: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          children: [
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _searchCtrl,
                    decoration: InputDecoration(
                      labelText: 'Search by name or code',
                      border: const OutlineInputBorder(),
                      suffixIcon: IconButton(
                        icon: const Icon(Icons.search),
                        onPressed: _load,
                      ),
                    ),
                    onSubmitted: (_) => _load(),
                  ),
                ),
                const SizedBox(width: 12),
                DropdownButton<int>(
                  value: _year,
                  items: [
                    for (final year in [thisYear - 1, thisYear, thisYear + 1])
                      DropdownMenuItem(value: year, child: Text('$year')),
                  ],
                  onChanged: (v) {
                    if (v != null) {
                      _year = v;
                      _load();
                    }
                  },
                ),
              ],
            ),
            const SizedBox(height: 12),
            Expanded(child: _buildList()),
          ],
        ),
      ),
    );
  }

  Widget _buildList() {
    if (_isLoading) return const Center(child: CircularProgressIndicator());
    if (_error != null) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(_error!, style: const TextStyle(color: Colors.red)),
            const SizedBox(height: 8),
            FilledButton(onPressed: _load, child: const Text('Retry')),
          ],
        ),
      );
    }
    if (_people.isEmpty) {
      return const Center(child: Text('No employees found.'));
    }
    final hasMore = _people.length < _total;
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.builder(
        // The last person must not hide behind the button.
        padding: const EdgeInsets.only(bottom: 72),
        itemCount: _people.length + (hasMore ? 1 : 0),
        itemBuilder: (ctx, i) {
          if (i == _people.length) {
            return Center(
              child: TextButton(
                onPressed: _isLoadingMore ? null : _loadMore,
                child: Text(_isLoadingMore ? 'Loading...' : 'Show More'),
              ),
            );
          }
          final person = _people[i];
          final isOwn = person['id'] == widget.currentUserId;
          return Card(
            child: ListTile(
              isThreeLine: true,
              title: Text(personName(person)),
              subtitle: Text(
                [
                  for (final b in _balancesOf(person))
                    '${leaveTypeName(b['leaveType'])}: '
                        '${b['isSet'] == true ? '${dayCount(b['available'])} of ${daysText(b['totalAllowed'])} left' : 'not set'}',
                  if (isOwn) 'Another HR user or an admin must set your leave.',
                ].join('\n'),
              ),
              trailing: isOwn ? null : const Icon(Icons.edit),
              onTap: isOwn || _isSubmitting ? null : () => _setFor(person),
            ),
          );
        },
      ),
    );
  }
}
