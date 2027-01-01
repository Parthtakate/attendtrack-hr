import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import 'holidays_repository.dart';

class HolidayManagementScreen extends ConsumerStatefulWidget {
  const HolidayManagementScreen({super.key});

  @override
  ConsumerState<HolidayManagementScreen> createState() =>
      _HolidayManagementScreenState();
}

class _HolidayManagementScreenState extends ConsumerState<HolidayManagementScreen> {
  int _month = DateTime.now().month;
  int _year = DateTime.now().year;
  bool _loading = true;
  Map<String, dynamic> _config = {};
  List<dynamic> _states = [];
  List<dynamic> _weekdays = [];
  String _stateCode = 'MH';
  Set<String> _weeklyOffs = {'SUN'};
  Set<String> _observedHolidayDates = {};
  Set<String> _disabledHolidayDates = {};
  Map<String, dynamic> _working = {};
  Map<String, dynamic> _calendar = {};
  List<Map<String, dynamic>> _companyHolidays = [];

  @override
  void initState() {
    super.initState();
    _loadAll();
  }

  Future<void> _loadAll() async {
    setState(() => _loading = true);
    try {
      final repo = ref.read(holidaysRepositoryProvider);
      final config = await repo.getConfig();
      final holidays = await repo.getCompanyHolidays();
      if (!mounted) return;
      setState(() {
        _config = config;
        _states = config['states'] as List<dynamic>? ?? [];
        _weekdays = config['weekdays'] as List<dynamic>? ?? [];
        _stateCode = (config['stateCode'] as String?) ?? 'MH';
        _weeklyOffs = ((config['weeklyOffs'] as List<dynamic>?) ?? ['SUN'])
            .map((e) => e.toString())
            .toSet();
        _observedHolidayDates = ((config['observedHolidayDates'] as List<dynamic>?) ?? [])
            .map((e) => e.toString())
            .toSet();
        _disabledHolidayDates = ((config['disabledHolidayDates'] as List<dynamic>?) ?? [])
            .map((e) => e.toString())
            .toSet();
        _companyHolidays = holidays;
      });
      await _loadMonth();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _loadMonth() async {
    try {
      final repo = ref.read(holidaysRepositoryProvider);
      final working = await repo.getWorkingDays(month: _month, year: _year);
      final calendar = await repo.getCalendar(month: _month, year: _year);
      if (!mounted) return;
      setState(() {
        _working = working;
        _calendar = calendar;
      });
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    }
  }

  Future<void> _saveConfig() async {
    if (_weeklyOffs.isEmpty || _weeklyOffs.length >= 7) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Select 1 to 6 weekly off days')),
      );
      return;
    }
    try {
      await ref.read(holidaysRepositoryProvider).updateConfig(
            stateCode: _stateCode,
            weeklyOffs: _weeklyOffs.toList()..sort(),
            observedHolidayDates: _observedHolidayDates.toList()..sort(),
            disabledHolidayDates: _disabledHolidayDates.toList()..sort(),
          );
      await _loadAll();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Holiday configuration saved')),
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

  String _iso(DateTime d) =>
      '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-'
      '${d.day.toString().padLeft(2, '0')}';

  Future<void> _editHoliday({Map<String, dynamic>? holiday}) async {
    final nameController = TextEditingController(
      text: holiday?['name'] as String? ?? '',
    );
    DateTime selectedDate = holiday != null && holiday['date'] != null
        ? DateTime.tryParse(holiday['date'].toString()) ?? DateTime.now()
        : DateTime.now();
    String? stateCode = holiday?['stateCode'] as String?;

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          title: Text(holiday == null ? 'Add company holiday' : 'Edit company holiday'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: nameController,
                  decoration: const InputDecoration(labelText: 'Holiday name'),
                ),
                const SizedBox(height: 12),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('Date: ${_iso(selectedDate)}'),
                  trailing: const Icon(Icons.calendar_today),
                  onTap: () async {
                    final picked = await showDatePicker(
                      context: ctx,
                      initialDate: selectedDate,
                      firstDate: DateTime(2020),
                      lastDate: DateTime(2035),
                    );
                    if (picked != null) {
                      setDialogState(() => selectedDate = picked);
                    }
                  },
                ),
                DropdownButtonFormField<String?>(
                  value: stateCode,
                  decoration: const InputDecoration(labelText: 'Applies to'),
                  items: [
                    const DropdownMenuItem<String?>(
                      value: null,
                      child: Text('All states'),
                    ),
                    ..._states
                        .where((s) => s['code'] != 'IN')
                        .map(
                          (s) => DropdownMenuItem<String?>(
                            value: s['code'] as String,
                            child: Text(s['name'] as String),
                          ),
                        ),
                  ],
                  onChanged: (v) => setDialogState(() => stateCode = v),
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
                if (nameController.text.trim().isEmpty) return;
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
      final repo = ref.read(holidaysRepositoryProvider);
      if (holiday == null) {
        await repo.createCompanyHoliday(
          name: nameController.text.trim(),
          date: _iso(selectedDate),
          stateCode: stateCode,
        );
      } else {
        await repo.updateCompanyHoliday(
          holiday['id'] as String,
          name: nameController.text.trim(),
          date: _iso(selectedDate),
          stateCode: stateCode,
        );
      }
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    }
  }

  Future<void> _deactivate(String id) async {
    try {
      await ref.read(holidaysRepositoryProvider).deactivateCompanyHoliday(id);
      await _loadAll();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    }
  }

  Future<bool> _confirmHolidayChange({
    required String title,
    required String message,
  }) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: Text(message),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Confirm'),
          ),
        ],
      ),
    );
    return ok == true;
  }

  Future<void> _toggleDisabledHoliday(
    Map<String, dynamic> holiday,
    bool disabled,
  ) async {
    final date = (holiday['date'] ?? '').toString();
    final name = (holiday['name'] ?? '').toString();
    if (disabled) {
      setState(() => _disabledHolidayDates.remove(date));
      return;
    }
    final tentative = holiday['tentative'] == true;
    final ok = await _confirmHolidayChange(
      title: tentative ? 'Disable tentative holiday?' : 'Disable default holiday?',
      message: '$name ($date) will stop counting as a paid holiday after you save '
          'the configuration. For tentative dates, verify the official government '
          'notification and add a company holiday correction if the actual date differs.',
    );
    if (!ok || !mounted) return;
    setState(() {
      _disabledHolidayDates.add(date);
      _observedHolidayDates.remove(date);
    });
  }

  Future<void> _confirmTentativeHoliday(Map<String, dynamic> holiday) async {
    final date = (holiday['date'] ?? '').toString();
    final name = (holiday['name'] ?? '').toString();
    final ok = await _confirmHolidayChange(
      title: 'Confirm tentative holiday?',
      message: '$name ($date) is tentative. Confirm only after checking the '
          'official government notification. It will be treated as observed after '
          'you save the configuration.',
    );
    if (!ok || !mounted) return;
    setState(() {
      _observedHolidayDates.add(date);
      _disabledHolidayDates.remove(date);
    });
  }

  Widget _row(String label, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [Text(label), Text(value)],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final breakdown = _working['breakdown'] as Map<String, dynamic>? ?? {};
    final version = (_calendar['indiaCalendarVersion'] as String?) ??
        (_working['holidayCalendarVersion'] as String?) ??
        (_config['indiaCalendarVersion'] as String?) ??
        '';
    return Scaffold(
      appBar: AppBar(title: const Text('Holiday & Working Days')),
      floatingActionButton: FloatingActionButton(
        onPressed: () => _editHoliday(),
        child: const Icon(Icons.add),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                Row(
                  children: [
                    DropdownButton<int>(
                      value: _month,
                      items: List.generate(
                        12,
                        (i) => DropdownMenuItem(
                          value: i + 1,
                          child: Text('Month ${i + 1}'),
                        ),
                      ),
                      onChanged: (v) {
                        setState(() => _month = v ?? _month);
                        _loadMonth();
                      },
                    ),
                    const SizedBox(width: 16),
                    DropdownButton<int>(
                      value: _year,
                      items: [2025, 2026, 2027]
                          .map(
                            (y) => DropdownMenuItem(value: y, child: Text('$y')),
                          )
                          .toList(),
                      onChanged: (v) {
                        setState(() => _year = v ?? _year);
                        _loadMonth();
                      },
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'Working-day breakdown',
                          style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16),
                        ),
                        const Divider(),
                        _row('Calendar days', '${breakdown['calendarDays'] ?? 0}'),
                        _row('Weekly offs excluded', '${breakdown['weeklyOffCount'] ?? 0}'),
                        _row('India holidays', '${breakdown['indiaHolidayCount'] ?? 0}'),
                        _row('Company holidays', '${breakdown['companyHolidayCount'] ?? 0}'),
                        _row('Duplicates skipped', '${breakdown['duplicateCount'] ?? 0}'),
                        _row('Working days (salary denominator)',
                            '${_working['workingDays'] ?? breakdown['workingDays'] ?? 0}'),
                        _row('Holiday calendar version', version),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'Configuration',
                          style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16),
                        ),
                        const Divider(),
                        DropdownButtonFormField<String>(
                          value: _stateCode,
                          decoration: const InputDecoration(labelText: 'Indian state'),
                          items: _states
                              .map(
                                (s) => DropdownMenuItem<String>(
                                  value: s['code'] as String,
                                  child: Text(s['name'] as String),
                                ),
                              )
                              .toList(),
                          onChanged: (v) =>
                              setState(() => _stateCode = v ?? _stateCode),
                        ),
                        const SizedBox(height: 8),
                        const Text('Weekly offs'),
                        Wrap(
                          spacing: 8,
                          children: _weekdays.map((w) {
                            final code = w['code'] as String;
                            return FilterChip(
                              label: Text(w['label'] as String),
                              selected: _weeklyOffs.contains(code),
                              onSelected: (selected) => setState(() {
                                if (selected) {
                                  _weeklyOffs.add(code);
                                } else {
                                  _weeklyOffs.remove(code);
                                }
                              }),
                            );
                          }).toList(),
                        ),
                        const SizedBox(height: 8),
                        Align(
                          alignment: Alignment.centerRight,
                          child: FilledButton(
                            onPressed: _saveConfig,
                            child: const Text('Save configuration'),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'India holidays (select what the company observes)',
                          style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16),
                        ),
                        const SizedBox(height: 4),
                        const Text(
                          'Restricted/optional holidays are not auto-applied. '
                          'Tentative lunar/Islamic dates must be confirmed; disable a wrong default and add a company holiday correction if needed.',
                          style: TextStyle(fontSize: 12),
                        ),
                        const Divider(),
                        if (((_calendar['indiaHolidaysAll'] as List<dynamic>?) ?? []).isEmpty)
                          const Text('No default India holidays in this month.')
                        else
                          ...((_calendar['indiaHolidaysAll'] as List<dynamic>?) ?? [])
                              .cast<Map<String, dynamic>>()
                              .map((h) {
                            final date = (h['date'] ?? '').toString();
                            final kind = (h['kind'] ?? '').toString();
                            final tentative = h['tentative'] == true;
                            final observed = h['observed'] == true;
                            final disabled = h['disabledByAdmin'] == true;
                            final isRestricted = kind == 'RESTRICTED_OPTIONAL';
                            final defaultObserved = h['defaultObserved'] == true;
                            final isOptInState = kind == 'STATE_PUBLIC' && !defaultObserved;
                            final canOptIn = isRestricted || isOptInState;
                            return ListTile(
                              contentPadding: EdgeInsets.zero,
                              title: Text(h['name'] as String? ?? ''),
                              subtitle: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    '$date • $kind'
                                    '${h['stateCode'] != null ? ' (${h['stateCode']})' : ''}'
                                    '${tentative ? ' • TENTATIVE (confirm)' : ''}'
                                    '${disabled ? ' • disabled by admin' : ''}'
                                    '${!observed && !disabled ? ' • not observed' : ''}',
                                  ),
                                  if ((h['sourceNote'] ?? '').toString().isNotEmpty)
                                    Text(
                                      h['sourceNote'].toString(),
                                      style: const TextStyle(fontSize: 11),
                                    ),
                                ],
                              ),
                              trailing: Wrap(
                                spacing: 4,
                                crossAxisAlignment: WrapCrossAlignment.center,
                                children: [
                                  // Restricted/optional and non-default state holidays are opt-in.
                                  // Mandatory/default holidays are controlled by Confirm/Disable.
                                  if (canOptIn)
                                    FilterChip(
                                      label: Text(observed ? 'Observed' : 'Observe'),
                                      selected: observed,
                                      onSelected: (v) => setState(() {
                                        if (v) {
                                          _observedHolidayDates.add(date);
                                          _disabledHolidayDates.remove(date);
                                        } else {
                                          _observedHolidayDates.remove(date);
                                        }
                                      }),
                                    ),
                                  if (tentative && !disabled)
                                    IconButton(
                                      tooltip: 'Confirm tentative date',
                                      icon: Icon(
                                        observed
                                            ? Icons.verified
                                            : Icons.verified_outlined,
                                      ),
                                      onPressed: () => _confirmTentativeHoliday(h),
                                    ),
                                  IconButton(
                                    tooltip: disabled ? 'Enable default' : 'Disable wrong/tentative default',
                                    icon: Icon(disabled ? Icons.undo : Icons.block),
                                    onPressed: () =>
                                        _toggleDisabledHoliday(h, disabled),
                                  ),
                                ],
                              ),
                            );
                          }),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'Company holidays (editable)',
                          style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16),
                        ),
                        const Divider(),
                        if (_companyHolidays.isEmpty)
                          const Text('No company holidays configured.')
                        else
                          ..._companyHolidays.map(
                            (h) => ListTile(
                              contentPadding: EdgeInsets.zero,
                              title: Text(h['name'] as String),
                              subtitle: Text(
                                '${h['date']}'
                                '${h['stateCode'] != null ? ' (${h['stateCode']})' : ''}'
                                '${h['isActive'] == true ? '' : ' • inactive'}',
                              ),
                              trailing: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  IconButton(
                                    icon: const Icon(Icons.edit),
                                    onPressed: () => _editHoliday(holiday: h),
                                  ),
                                  if (h['isActive'] == true)
                                    IconButton(
                                      icon: const Icon(Icons.block),
                                      onPressed: () =>
                                          _deactivate(h['id'] as String),
                                    ),
                                ],
                              ),
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
    );
  }
}
