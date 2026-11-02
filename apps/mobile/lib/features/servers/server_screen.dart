import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/auth.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../../core/repo.dart';
import '../widgets.dart';

/// One server: who it is, power now, Power on / off / restart, sensors, recent events, console.
class ServerScreen extends ConsumerStatefulWidget {
  const ServerScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<ServerScreen> createState() => _ServerScreenState();
}

class _ServerScreenState extends ConsumerState<ServerScreen> {
  String? _busyAction;

  Future<void> _power(String action, String label) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: Text('$label?'),
        content: Text(action == 'power_off' ? 'The server is switched off at once, like holding the power button.' : 'The command goes to the BMC now.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: Text(label)),
        ],
      ),
    );
    if (ok != true) return;
    setState(() => _busyAction = action);
    try {
      final r = await ref.read(apiProvider).post('/ipmi/${widget.id}/power', data: {'action': action}) as Map<String, dynamic>;
      if (!mounted) return;
      toast(context, r['pending'] == true ? 'Sent. The BMC is slow to confirm; check the power state in a minute.' : (r['message']?.toString() ?? '$label: command sent'));
      Future.delayed(const Duration(seconds: 20), () {
        if (mounted) ref.invalidate(bmcStatusProvider(widget.id));
      });
    } catch (e) {
      if (mounted) toast(context, ApiClient.describe(e).message, error: true);
    } finally {
      if (mounted) setState(() => _busyAction = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final asset = ref.watch(assetProvider(widget.id));
    final canOperate = ref.watch(authProvider).currentOrg?.role != 'VIEWER';
    return Scaffold(
      appBar: AppBar(title: Text(asset.valueOrNull?.title ?? 'Server')),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(assetProvider(widget.id));
          ref.invalidate(bmcStatusProvider(widget.id));
          ref.invalidate(sensorsProvider(widget.id));
          ref.invalidate(assetEventsProvider(widget.id));
          await ref.read(assetProvider(widget.id).future);
        },
        child: AsyncBody<Asset>(
          value: asset,
          onRetry: () => ref.invalidate(assetProvider(widget.id)),
          builder: (a) => ListView(
            padding: const EdgeInsets.all(16),
            children: [
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      Expanded(child: Text(a.title, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700))),
                      StatusPill(a.status),
                    ]),
                    if (a.subtitle.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 2), child: Text(a.subtitle, style: const TextStyle(color: IwColors.muted))),
                    if (a.suspendedAt != null)
                      Container(
                        margin: const EdgeInsets.only(top: 10),
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(color: IwColors.degraded.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(10)),
                        child: const Text('This server is suspended.', style: TextStyle(color: IwColors.degraded, fontWeight: FontWeight.w600)),
                      ),
                    const SizedBox(height: 14),
                    Wrap(spacing: 24, runSpacing: 12, children: [
                      KV('BMC', a.ipmiAddress, mono: true),
                      KV('IP', a.ipAddress, mono: true),
                      KV('Serial', a.serialNumber, mono: true),
                      KV('Location', [a.datacenter ?? a.location, a.rack].where((s) => s != null && s.isNotEmpty).join(' · ')),
                      KV('Last seen', timeAgo(a.lastSeenAt)),
                      if (a.agent != null) KV('Reached via', a.agent!['name']?.toString()),
                    ]),
                  ]),
                ),
              ),
              const SectionTitle('Power'),
              _PowerCard(id: widget.id, busy: _busyAction, enabled: canOperate && a.suspendedAt == null && a.hasBmcLogin, onAction: _power, noLogin: !a.hasBmcLogin),
              const SectionTitle('Console'),
              Card(
                child: ListTile(
                  leading: const Icon(Icons.monitor_outlined, color: IwColors.accent),
                  title: const Text('Open console'),
                  subtitle: const Text("The server's screen, keyboard and mouse"),
                  trailing: const Icon(Icons.chevron_right),
                  enabled: canOperate,
                  onTap: () => context.push('/console/${widget.id}'),
                ),
              ),
              const SectionTitle('Sensors'),
              _Sensors(widget.id),
              const SectionTitle('Recent events'),
              _Events(widget.id),
              const SizedBox(height: 24),
            ],
          ),
        ),
      ),
    );
  }
}

class _PowerCard extends ConsumerWidget {
  const _PowerCard({required this.id, required this.busy, required this.enabled, required this.onAction, required this.noLogin});
  final String id;
  final String? busy;
  final bool enabled;
  final bool noLogin;
  final Future<void> Function(String action, String label) onAction;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final status = ref.watch(bmcStatusProvider(id));
    final power = status.valueOrNull?.powerState;
    final on = power == 'on';
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Icon(Icons.power_settings_new, color: status.isLoading ? IwColors.muted : (on ? IwColors.online : power == 'off' ? IwColors.offline : IwColors.muted)),
            const SizedBox(width: 10),
            Expanded(
              child: status.when(
                loading: () => const Text('Reading the power state…', style: TextStyle(color: IwColors.muted)),
                error: (e, _) => Text(errorText(e), style: const TextStyle(color: IwColors.offline, fontSize: 12)),
                data: (s) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(on ? 'Powered on' : power == 'off' ? 'Powered off' : 'Power state unknown', style: const TextStyle(fontWeight: FontWeight.w600)),
                  Text(
                    [if (s.temperature != null) '${s.temperature!.round()} °C', if (s.powerConsumption != null) '${s.powerConsumption!.round()} W', if (s.error != null) s.error!, 'read ${timeAgo(s.lastUpdated)}'].join(' · '),
                    style: const TextStyle(color: IwColors.muted, fontSize: 12),
                  ),
                ]),
              ),
            ),
            IconButton(onPressed: () => ref.invalidate(bmcStatusProvider(id)), icon: const Icon(Icons.refresh), tooltip: 'Read again'),
          ]),
          if (noLogin)
            const Padding(padding: EdgeInsets.only(top: 8), child: Text('No BMC login saved for this server (Credentials on the web app).', style: TextStyle(color: IwColors.muted, fontSize: 12)))
          else ...[
            const SizedBox(height: 12),
            Row(children: [
              Expanded(child: _PowerButton('Power on', Icons.power, 'power_on', busy, enabled && !on, onAction)),
              const SizedBox(width: 8),
              Expanded(child: _PowerButton('Power off', Icons.power_off, 'power_off', busy, enabled && power != 'off', onAction, danger: true)),
              const SizedBox(width: 8),
              Expanded(child: _PowerButton('Restart', Icons.restart_alt, 'reset', busy, enabled && on, onAction)),
            ]),
          ],
        ]),
      ),
    );
  }
}

class _PowerButton extends StatelessWidget {
  const _PowerButton(this.label, this.icon, this.action, this.busy, this.enabled, this.onAction, {this.danger = false});
  final String label;
  final IconData icon;
  final String action;
  final String? busy;
  final bool enabled;
  final bool danger;
  final Future<void> Function(String, String) onAction;
  @override
  Widget build(BuildContext context) {
    final working = busy == action;
    return OutlinedButton.icon(
      onPressed: enabled && busy == null ? () => onAction(action, label) : null,
      style: OutlinedButton.styleFrom(foregroundColor: danger ? IwColors.offline : null, padding: const EdgeInsets.symmetric(vertical: 12)),
      icon: working ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : Icon(icon, size: 18),
      label: Text(label, style: const TextStyle(fontSize: 12)),
    );
  }
}

class _Sensors extends ConsumerWidget {
  const _Sensors(this.id);
  final String id;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final sensors = ref.watch(sensorsProvider(id));
    return Card(
      child: sensors.when(
        loading: () => const Padding(padding: EdgeInsets.all(20), child: Center(child: CircularProgressIndicator())),
        error: (e, _) => ListTile(leading: const Icon(Icons.thermostat, color: IwColors.muted), title: const Text('Sensors not available'), subtitle: Text(errorText(e), maxLines: 2, overflow: TextOverflow.ellipsis)),
        data: (list) {
          final shown = [...list.where((s) => s.bad), ...list.where((s) => !s.bad && s.value != 'N/A' && s.value.isNotEmpty)].take(12).toList();
          if (shown.isEmpty) return const ListTile(title: Text('No sensor readings yet', style: TextStyle(color: IwColors.muted)));
          return Column(children: [
            for (final s in shown)
              ListTile(
                dense: true,
                leading: Icon(Icons.circle, size: 10, color: s.bad ? IwColors.offline : IwColors.online),
                title: Text(s.name),
                trailing: Text(s.value, style: TextStyle(fontWeight: FontWeight.w600, color: s.bad ? IwColors.offline : null)),
              ),
            if (list.length > shown.length) Padding(padding: const EdgeInsets.all(8), child: Text('${list.length - shown.length} more on the web app', style: const TextStyle(color: IwColors.muted, fontSize: 12))),
          ]);
        },
      ),
    );
  }
}

class _Events extends ConsumerWidget {
  const _Events(this.id);
  final String id;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final events = ref.watch(assetEventsProvider(id));
    return Card(
      child: events.when(
        loading: () => const Padding(padding: EdgeInsets.all(20), child: Center(child: CircularProgressIndicator())),
        error: (e, _) => ListTile(title: Text(errorText(e))),
        data: (p) => p.items.isEmpty
            ? const ListTile(title: Text('No events yet', style: TextStyle(color: IwColors.muted)))
            : Column(children: [
                for (final e in p.items.take(15))
                  ListTile(
                    dense: true,
                    leading: Icon(Icons.circle, size: 10, color: severityColor(e.severity)),
                    title: Text(e.message, maxLines: 3, overflow: TextOverflow.ellipsis),
                    subtitle: Text('${e.source} · ${timeAgo(e.occurredAt)}'),
                  ),
              ]),
      ),
    );
  }
}
