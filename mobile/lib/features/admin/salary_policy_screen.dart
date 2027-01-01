import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/network/api_error_mapper.dart';
import '../../core/network/dio_client.dart';

class SalaryPolicyScreen extends ConsumerStatefulWidget {
  const SalaryPolicyScreen({super.key, this.currentUserRole});

  final String? currentUserRole;

  @override
  ConsumerState<SalaryPolicyScreen> createState() => _SalaryPolicyScreenState();
}

class _SalaryPolicyScreenState extends ConsumerState<SalaryPolicyScreen> {
  final _basicCtrl = TextEditingController(text: '50');
  final _hraCtrl = TextEditingController(text: '20');
  final _allowancesCtrl = TextEditingController(text: '30');
  bool _loading = true;
  bool _saving = false;
  String? _error;
  int _version = 1;

  @override
  void initState() {
    super.initState();
    if (widget.currentUserRole == 'ADMIN') {
      _load();
    }
  }

  @override
  void dispose() {
    _basicCtrl.dispose();
    _hraCtrl.dispose();
    _allowancesCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await ref
          .read(dioClientProvider)
          .get<Map<String, dynamic>>('/config/salary-policy');
      final data = res.data?['data'] as Map<String, dynamic>? ?? {};
      if (mounted) {
        setState(() {
          _version = (data['version'] as num?)?.toInt() ?? 1;
          _basicCtrl.text = '${data['basicPct'] ?? 50}';
          _hraCtrl.text = '${data['hraPct'] ?? 20}';
          _allowancesCtrl.text = '${data['allowancesPct'] ?? 30}';
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = ApiErrorMapper.toFriendlyMessage(e));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _save() async {
    final basic = double.tryParse(_basicCtrl.text.trim()) ?? -1;
    final hra = double.tryParse(_hraCtrl.text.trim()) ?? -1;
    final allowances = double.tryParse(_allowancesCtrl.text.trim()) ?? -1;

    if (basic < 0 || hra < 0 || allowances < 0 || (basic + hra + allowances - 100).abs() > 0.001) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Percentages must be non-negative and total 100%.')),
      );
      return;
    }

    setState(() => _saving = true);
    try {
      final res = await ref.read(dioClientProvider).patch<Map<String, dynamic>>(
        '/config/salary-policy',
        data: {
          'basicPct': basic,
          'hraPct': hra,
          'allowancesPct': allowances,
        },
      );
      final data = res.data?['data'] as Map<String, dynamic>? ?? {};
      if (mounted) {
        setState(() => _version = (data['version'] as num?)?.toInt() ?? _version + 1);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Salary policy v$_version saved.')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(ApiErrorMapper.toFriendlyMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (widget.currentUserRole != 'ADMIN') {
      return Scaffold(
        appBar: AppBar(title: const Text('Salary Policy')),
        body: const Center(child: Text('Access Denied: Admin only.')),
      );
    }

    return Scaffold(
      appBar: AppBar(title: Text('Salary Policy (v$_version)')),
      body: _loading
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
              : Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      TextField(
                        controller: _basicCtrl,
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(labelText: 'Basic (%)'),
                      ),
                      const SizedBox(height: 12),
                      TextField(
                        controller: _hraCtrl,
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(labelText: 'HRA (%)'),
                      ),
                      const SizedBox(height: 12),
                      TextField(
                        controller: _allowancesCtrl,
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(labelText: 'Allowances (%)'),
                      ),
                      const SizedBox(height: 20),
                      FilledButton(
                        onPressed: _saving ? null : _save,
                        child: Text(_saving ? 'Saving...' : 'Save Policy'),
                      ),
                    ],
                  ),
                ),
    );
  }
}
