import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/auth.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../../core/repo.dart';
import '../screens.dart';
import '../widgets.dart';

/// Customer portal: the customer's own servers.
class PortalServersScreen extends ConsumerWidget {
  const PortalServersScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final servers = ref.watch(portalServersProvider);
    final me = ref.watch(portalMeProvider).valueOrNull;
    return Scaffold(
      appBar: AppBar(
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text((me?['provider'] ?? 'Customer portal').toString(), style: const TextStyle(fontSize: 11, letterSpacing: 2, color: IwColors.muted)),
          const Text('My servers'),
        ]),
      ),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(portalServersProvider.future),
        child: AsyncBody<List<PortalServer>>(
          value: servers,
          onRetry: () => ref.invalidate(portalServersProvider),
          emptyWhen: (l) => l.isEmpty,
          emptyText: 'No servers are linked to your account yet.',
          builder: (list) => ListView.separated(
            padding: const EdgeInsets.all(16),
            itemCount: list.length,
            separatorBuilder: (_, __) => const SizedBox(height: 8),
            itemBuilder: (_, i) {
              final s = list[i];
              return Card(
                child: ListTile(
                  leading: StatusDot(s.status, size: 12),
                  title: Text(s.title, style: const TextStyle(fontWeight: FontWeight.w600)),
                  subtitle: Text([s.subtitle, if (s.datacenter != null) s.datacenter!].where((x) => x.isNotEmpty).join(' · ')),
                  trailing: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [
                    Text(statusLabel(s.status), style: TextStyle(color: statusColor(s.status), fontSize: 12, fontWeight: FontWeight.w600)),
                    Text(timeAgo(s.lastSeenAt), style: const TextStyle(color: IwColors.muted, fontSize: 11)),
                  ]),
                  onTap: () => context.go('/portal/servers/${s.id}'),
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}

/// One of the customer's servers: hardware, power, console.
class PortalServerScreen extends ConsumerStatefulWidget {
  const PortalServerScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<PortalServerScreen> createState() => _PortalServerScreenState();
}

class _PortalServerScreenState extends ConsumerState<PortalServerScreen> {
  String? _busy;

  Future<void> _power(String action, String label) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: Text('$label?'),
        content: Text(action == 'off' ? 'The server is switched off at once, like holding the power button.' : 'The command goes to the server now.'),
        actions: [TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(context, true), child: Text(label))],
      ),
    );
    if (ok != true) return;
    setState(() => _busy = action);
    try {
      final r = await ref.read(apiProvider).post('/portal/servers/${widget.id}/power', data: {'action': action}) as Map<String, dynamic>;
      if (mounted) toast(context, r['message']?.toString() ?? '$label: command sent');
      Future.delayed(const Duration(seconds: 20), () {
        if (mounted) ref.invalidate(portalPowerProvider(widget.id));
      });
    } catch (e) {
      if (mounted) toast(context, ApiClient.describe(e).message, error: true);
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  Future<void> _console() async {
    setState(() => _busy = 'console');
    try {
      final r = await ref.read(apiProvider).post('/portal/servers/${widget.id}/console') as Map<String, dynamic>;
      final url = Uri.parse(r['url'] as String);
      if (!mounted) return;
      // Milestone 2 shows this console inside the app; until then the phone's browser opens the console page
      final opened = await launchUrl(url, mode: LaunchMode.externalApplication);
      if (!opened && mounted) toast(context, 'Could not open the console page', error: true);
    } catch (e) {
      if (mounted) toast(context, ApiClient.describe(e).message, error: true);
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final server = ref.watch(portalServerProvider(widget.id));
    final power = ref.watch(portalPowerProvider(widget.id));
    final p = power.valueOrNull;
    return Scaffold(
      appBar: AppBar(title: Text(server.valueOrNull?.title ?? 'Server')),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(portalServerProvider(widget.id));
          ref.invalidate(portalPowerProvider(widget.id));
          await ref.read(portalServerProvider(widget.id).future);
        },
        child: AsyncBody<PortalServer>(
          value: server,
          onRetry: () => ref.invalidate(portalServerProvider(widget.id)),
          builder: (s) {
            final hw = s.hardware;
            final suspended = s.suspendedAt != null;
            return ListView(padding: const EdgeInsets.all(16), children: [
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [Expanded(child: Text(s.title, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700))), StatusPill(s.status)]),
                    if (s.subtitle.isNotEmpty) Text(s.subtitle, style: const TextStyle(color: IwColors.muted)),
                    if (suspended)
                      Container(
                        margin: const EdgeInsets.only(top: 10),
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(color: IwColors.degraded.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(10)),
                        child: Text('This server is suspended. ${s.suspendReason ?? ''} Power and console come back when your provider lifts the suspension.', style: const TextStyle(color: IwColors.degraded)),
                      ),
                    const SizedBox(height: 14),
                    Wrap(spacing: 24, runSpacing: 12, children: [
                      KV('IP address', s.ipAddress, mono: true),
                      KV('Serial', s.serialNumber, mono: true),
                      KV('Data center', s.datacenter),
                      KV('Last seen', timeAgo(s.lastSeenAt)),
                    ]),
                  ]),
                ),
              ),
              const SectionTitle('Power'),
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      Icon(Icons.power_settings_new, color: p == 'on' ? IwColors.online : p == 'off' ? IwColors.offline : IwColors.muted),
                      const SizedBox(width: 10),
                      Expanded(child: Text(power.isLoading ? 'Reading the power state…' : p == 'on' ? 'Powered on' : p == 'off' ? 'Powered off' : 'Power state unknown', style: const TextStyle(fontWeight: FontWeight.w600))),
                      IconButton(onPressed: () => ref.invalidate(portalPowerProvider(widget.id)), icon: const Icon(Icons.refresh)),
                    ]),
                    const SizedBox(height: 12),
                    Row(children: [
                      Expanded(child: OutlinedButton.icon(onPressed: suspended || _busy != null || p == 'on' ? null : () => _power('on', 'Power on'), icon: const Icon(Icons.power, size: 18), label: const Text('Power on', style: TextStyle(fontSize: 12)))),
                      const SizedBox(width: 8),
                      Expanded(child: OutlinedButton.icon(onPressed: suspended || _busy != null || p == 'off' ? null : () => _power('off', 'Power off'), style: OutlinedButton.styleFrom(foregroundColor: IwColors.offline), icon: const Icon(Icons.power_off, size: 18), label: const Text('Power off', style: TextStyle(fontSize: 12)))),
                      const SizedBox(width: 8),
                      Expanded(child: OutlinedButton.icon(onPressed: suspended || _busy != null || p != 'on' ? null : () => _power('restart', 'Restart'), icon: const Icon(Icons.restart_alt, size: 18), label: const Text('Restart', style: TextStyle(fontSize: 12)))),
                    ]),
                  ]),
                ),
              ),
              const SectionTitle('Console'),
              Card(
                child: ListTile(
                  leading: const Icon(Icons.monitor_outlined, color: IwColors.accent),
                  title: const Text('Open console'),
                  subtitle: const Text("Your server's screen, keyboard and mouse for 5 minutes"),
                  trailing: _busy == 'console' ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.chevron_right),
                  enabled: !suspended && _busy == null,
                  onTap: _console,
                ),
              ),
              if (hw != null) ...[
                const SectionTitle('Hardware'),
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Wrap(spacing: 24, runSpacing: 12, children: [
                        KV('Processors', hw['cores'] != null ? '${hw['cores']} cores' : null),
                        KV('Memory', hw['ramGB'] != null ? '${hw['ramGB']} GB' : null),
                        KV('Storage', hw['storageGB'] != null ? '${hw['storageGB']} GB · ${hw['drives']} drive${hw['drives'] == 1 ? '' : 's'}' : null),
                      ]),
                      if (hw['cpu'] != null) Padding(padding: const EdgeInsets.only(top: 10), child: Text(hw['cpu'].toString(), style: const TextStyle(color: IwColors.muted, fontSize: 12))),
                      if (hw['memory'] != null) Text(hw['memory'].toString(), style: const TextStyle(color: IwColors.muted, fontSize: 12)),
                      if (s.hardwareReadAt != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text('Read from the server ${timeAgo(s.hardwareReadAt)}', style: const TextStyle(color: IwColors.muted, fontSize: 11))),
                    ]),
                  ),
                ),
              ],
              const SizedBox(height: 24),
            ]);
          },
        ),
      ),
    );
  }
}

/// Uptime of the customer's servers for one month.
class PortalUptimeScreen extends ConsumerStatefulWidget {
  const PortalUptimeScreen({super.key});
  @override
  ConsumerState<PortalUptimeScreen> createState() => _PortalUptimeScreenState();
}

class _PortalUptimeScreenState extends ConsumerState<PortalUptimeScreen> {
  DateTime _month = DateTime(DateTime.now().year, DateTime.now().month);
  String get _key => DateFormat('yyyy-MM').format(_month);

  @override
  Widget build(BuildContext context) {
    final report = ref.watch(slaProvider(_key));
    final now = DateTime.now();
    return Scaffold(
      appBar: AppBar(
        title: const Text('Uptime'),
        actions: [
          IconButton(onPressed: () => setState(() => _month = DateTime(_month.year, _month.month - 1)), icon: const Icon(Icons.chevron_left)),
          Center(child: Text(DateFormat('MMM yyyy').format(_month), style: const TextStyle(fontWeight: FontWeight.w600))),
          IconButton(onPressed: _month.year == now.year && _month.month == now.month ? null : () => setState(() => _month = DateTime(_month.year, _month.month + 1)), icon: const Icon(Icons.chevron_right)),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(slaProvider(_key).future),
        child: AsyncBody<SlaReport>(
          value: report,
          onRetry: () => ref.invalidate(slaProvider(_key)),
          builder: (r) => ListView(padding: const EdgeInsets.all(16), children: [
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(children: [
                  Text(r.average == null ? '—' : '${r.average!.toStringAsFixed(2)} %', style: TextStyle(fontSize: 34, fontWeight: FontWeight.w700, color: (r.average ?? 100) >= 99.9 ? IwColors.online : IwColors.degraded)),
                  Text('Average uptime${r.partial ? ' (month so far)' : ''}', style: const TextStyle(color: IwColors.muted)),
                ]),
              ),
            ),
            const SizedBox(height: 10),
            for (final s in r.servers)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Card(
                  child: ListTile(
                    title: Text(s.hostname ?? s.id, style: const TextStyle(fontWeight: FontWeight.w600)),
                    subtitle: Text(s.downMinutes == 0 ? 'No downtime' : '${s.downMinutes} min down · ${s.outages.length} outage${s.outages.length == 1 ? '' : 's'}'),
                    trailing: Text(s.percent == null ? '—' : '${s.percent!.toStringAsFixed(2)} %', style: TextStyle(fontWeight: FontWeight.w700, color: (s.percent ?? 100) >= 99.9 ? IwColors.online : IwColors.degraded)),
                  ),
                ),
              ),
          ]),
        ),
      ),
    );
  }
}

/// Account: who you are, change password, app lock, sign out.
class PortalAccountScreen extends ConsumerWidget {
  const PortalAccountScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return MoreScreen(
      title: 'Account',
      extra: [
        Card(
          child: ListTile(
            leading: const Icon(Icons.password),
            title: const Text('Change password'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => showModalBottomSheet(context: context, isScrollControlled: true, builder: (_) => const _ChangePassword()),
          ),
        ),
      ],
    );
  }
}

class _ChangePassword extends ConsumerStatefulWidget {
  const _ChangePassword();
  @override
  ConsumerState<_ChangePassword> createState() => _ChangePasswordState();
}

class _ChangePasswordState extends ConsumerState<_ChangePassword> {
  final _current = TextEditingController();
  final _next = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _current.dispose();
    _next.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_next.text.length < 10 || !RegExp(r'[A-Za-z]').hasMatch(_next.text) || !RegExp(r'\d').hasMatch(_next.text)) {
      setState(() => _error = 'The new password needs at least 10 characters with letters and digits');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(apiProvider).post('/auth/password', data: {'currentPassword': _current.text, 'newPassword': _next.text});
      if (!mounted) return;
      Navigator.pop(context);
      toast(context, 'Password changed. Other devices are signed out.');
    } catch (e) {
      if (mounted) setState(() => _error = ApiClient.describe(e).message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 20, 20, 20 + MediaQuery.viewInsetsOf(context).bottom),
      child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const Text('Change password', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
        const SizedBox(height: 16),
        TextField(controller: _current, obscureText: true, decoration: const InputDecoration(labelText: 'Current password')),
        const SizedBox(height: 12),
        TextField(controller: _next, obscureText: true, decoration: const InputDecoration(labelText: 'New password (10+ characters, letters and digits)')),
        if (_error != null) Padding(padding: const EdgeInsets.only(top: 10), child: Text(_error!, style: const TextStyle(color: IwColors.offline))),
        const SizedBox(height: 16),
        FilledButton(onPressed: _busy ? null : _save, child: const Text('Save')),
      ]),
    );
  }
}
