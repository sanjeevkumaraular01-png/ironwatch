import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/chrome.dart';
import '../../app/theme.dart';
import '../../core/api.dart';
import '../../core/auth.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../../core/repo.dart';
import '../widgets.dart';
import 'servers_screen.dart';

/// The web's asset page: back link, the glowing header card (icon, name, status, power buttons, BMC / host IP /
/// serial / location / reached via / last seen), then the tab strip and the tab's content.
class ServerScreen extends ConsumerStatefulWidget {
  const ServerScreen({super.key, required this.id});
  final String id;
  @override
  ConsumerState<ServerScreen> createState() => _ServerScreenState();
}

const _tabs = ['Overview', 'Hardware', 'IPMI', 'Monitoring', 'Events', 'Console', 'Credentials'];

class _ServerScreenState extends ConsumerState<ServerScreen> {
  int _tab = 0;
  String? _busy;

  Future<void> _power(String action, String label) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: Text('$label?'),
        content: Text(action == 'power_off' ? 'The server is switched off at once, like holding the power button.' : 'The command goes to the BMC now.'),
        actions: [TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')), FilledButton(onPressed: () => Navigator.pop(context, true), child: Text(label))],
      ),
    );
    if (ok != true) return;
    setState(() => _busy = action);
    try {
      final r = await ref.read(apiProvider).post('/ipmi/${widget.id}/power', data: {'action': action}) as Map<String, dynamic>;
      if (!mounted) return;
      toast(context, r['pending'] == true ? 'Sent to the BMC. It is slow to confirm; the power state updates when it answers.' : (r['message']?.toString() ?? '$label: command sent'));
      Future.delayed(const Duration(seconds: 20), () {
        if (mounted) ref.invalidate(bmcStatusProvider(widget.id));
      });
    } catch (e) {
      if (mounted) toast(context, ApiClient.describe(e).message, error: true);
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    final asset = ref.watch(assetProvider(widget.id));
    final canOperate = ref.watch(authProvider).currentOrg?.role != 'VIEWER';
    return AppChrome(
      child: RefreshIndicator(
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
          builder: (a) {
            final power = ref.watch(bmcStatusProvider(widget.id)).valueOrNull?.powerState;
            final enabled = canOperate && a.suspendedAt == null && a.hasBmcLogin && _busy == null;
            return ListView(padding: const EdgeInsets.fromLTRB(16, 14, 16, 24), children: [
              InkWell(
                onTap: () => context.go('/servers'),
                child: Row(children: [Icon(Icons.chevron_left, size: 18, color: c.mutedForeground), Text('Back to Assets', style: TextStyle(fontSize: 14, color: c.mutedForeground))]),
              ),
              const SizedBox(height: 12),
              IwCard(
                glow: true,
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Container(
                      width: 52,
                      height: 52,
                      decoration: BoxDecoration(borderRadius: BorderRadius.circular(14), color: c.primary.withValues(alpha: 0.12), border: Border.all(color: c.primary.withValues(alpha: 0.35)), boxShadow: [BoxShadow(color: c.primary.withValues(alpha: 0.35), blurRadius: 18, spreadRadius: -4)]),
                      child: Icon(assetTypeIcon(a.assetType), color: c.primary, size: 26),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Wrap(spacing: 8, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
                          Text(a.title, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700, height: 1.1)),
                          StatusPill(a.status),
                          if (a.status == 'MAINTENANCE' || a.suspendedAt != null) _SmallChip(a.suspendedAt != null ? 'Suspended' : 'Maintenance', Icons.build_outlined),
                        ]),
                        const SizedBox(height: 6),
                        Text([a.subtitle, a.ipmiAddress ?? a.ipAddress, a.datacenter].where((s) => s != null && s.isNotEmpty).join(' • '), style: TextStyle(fontSize: 13, color: c.mutedForeground)),
                      ]),
                    ),
                  ]),
                  const SizedBox(height: 16),
                  Row(children: [
                    Expanded(child: IwButton('Power On', icon: Icons.power_settings_new, color: Iw.online, expand: true, busy: _busy == 'power_on', onTap: enabled && power != 'on' ? () => _power('power_on', 'Power On') : null)),
                    const SizedBox(width: 8),
                    Expanded(child: IwButton('Power Off', icon: Icons.power_settings_new, color: Iw.offline, expand: true, busy: _busy == 'power_off', onTap: enabled && power != 'off' ? () => _power('power_off', 'Power Off') : null)),
                  ]),
                  const SizedBox(height: 8),
                  Row(children: [
                    Expanded(child: IwButton('Cycle', icon: Icons.sync, color: Iw.online, expand: true, busy: _busy == 'power_cycle', onTap: enabled ? () => _power('power_cycle', 'Cycle') : null)),
                    const SizedBox(width: 8),
                    Expanded(child: IwButton('Reset', icon: Icons.bolt, color: Iw.degraded, expand: true, busy: _busy == 'reset', onTap: enabled && power == 'on' ? () => _power('reset', 'Reset') : null)),
                  ]),
                  if (!a.hasBmcLogin) Padding(padding: const EdgeInsets.only(top: 8), child: Text('No BMC login saved: add Redfish or IPMI credentials under Credentials.', style: TextStyle(fontSize: 12, color: c.mutedForeground))),
                  const SizedBox(height: 18),
                  GridView.count(
                    crossAxisCount: 2,
                    shrinkWrap: true,
                    physics: const NeverScrollableScrollPhysics(),
                    childAspectRatio: 4.2,
                    mainAxisSpacing: 10,
                    children: [
                      KV('BMC', a.ipmiAddress, mono: true),
                      KV('Host IP', a.ipAddress, mono: true),
                      KV('Serial', a.serialNumber, mono: true),
                      KV('Location', a.datacenter ?? a.location, mono: true),
                      KV('Reached via', a.agent?['name']?.toString() ?? 'Direct', mono: true),
                      KV('Last seen', timeAgo(a.lastSeenAt), mono: true),
                    ],
                  ),
                ]),
              ),
              const SizedBox(height: 14),
              PillTabs(tabs: _tabs, selected: _tab, onSelect: (i) => setState(() => _tab = i)),
              const SizedBox(height: 14),
              switch (_tab) {
                0 => _OverviewTab(a),
                1 => _HardwareTab(widget.id),
                2 => _IpmiTab(widget.id),
                3 => _MonitoringTab(widget.id),
                4 => _EventsTab(widget.id),
                5 => _ConsoleTab(widget.id, canOperate),
                _ => _CredentialsTab(a),
              },
            ]);
          },
        ),
      ),
    );
  }
}

class _SmallChip extends StatelessWidget {
  const _SmallChip(this.text, this.icon);
  final String text;
  final IconData icon;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(color: c.secondary, borderRadius: BorderRadius.circular(999), border: Border.all(color: c.border)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [Icon(icon, size: 12, color: c.mutedForeground), const SizedBox(width: 4), Text(text, style: TextStyle(fontSize: 12, color: c.foreground))]),
    );
  }
}

/// "Asset Details": one field per row like the web
class _OverviewTab extends StatelessWidget {
  const _OverviewTab(this.a);
  final Asset a;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    final rows = <(String, Widget)>[
      ('Hostname', _v(context, a.hostname)),
      ('IP Address', _v(context, a.ipAddress, mono: true)),
      ('IPMI/BMC Address', _v(context, a.ipmiAddress, mono: true)),
      ('Reached via', _v(context, a.agent == null ? 'Directly from IronWatch' : 'DC agent ${a.agent!['name']}')),
      ('Type', Row(children: [Icon(assetTypeIcon(a.assetType), size: 16, color: c.primary), const SizedBox(width: 6), Text(assetTypeLabel(a.assetType))])),
      ('Status', Align(alignment: Alignment.centerLeft, child: StatusPill(a.status))),
      ('Vendor', _v(context, a.vendor)),
      ('Model', _v(context, a.model)),
      ('Serial Number', _v(context, a.serialNumber, mono: true)),
      ('Datacenter', _v(context, a.datacenter)),
      ('Rack', _v(context, a.rack)),
      ('Tags', _v(context, a.tags.isEmpty ? null : a.tags.join(', '))),
      ('Customer', _v(context, a.customerId == null ? 'None' : 'Assigned')),
      ('IronWatch ID', Row(children: [
        Expanded(child: Text(a.id, style: TextStyle(fontFamily: 'monospace', fontSize: 13, color: c.foreground))),
        IconButton(visualDensity: VisualDensity.compact, onPressed: () => Clipboard.setData(ClipboardData(text: a.id)), icon: Icon(Icons.copy, size: 14, color: c.mutedForeground)),
      ])),
      ('Last Seen', _v(context, timeAgo(a.lastSeenAt))),
      ('Created', _v(context, dateTime(a.j['createdAt'] as String?))),
      ('Updated', _v(context, dateTime(a.j['updatedAt'] as String?))),
    ];
    return IwCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Text('Asset Details', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
        const SizedBox(height: 12),
        for (final (label, value) in rows)
          Container(
            margin: const EdgeInsets.only(bottom: 8),
            padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
            decoration: BoxDecoration(color: c.secondary.withValues(alpha: 0.5), borderRadius: BorderRadius.circular(10)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(label, style: TextStyle(fontSize: 12, color: c.mutedForeground)), const SizedBox(height: 4), value]),
          ),
      ]),
    );
  }

  Widget _v(BuildContext context, String? v, {bool mono = false}) => Text(v?.isNotEmpty == true ? v! : '—', style: TextStyle(fontSize: 14, fontFamily: mono ? 'monospace' : null, color: iw(context).foreground));
}

final inventoryProvider = FutureProvider.autoDispose.family<Map<String, dynamic>?, String>((ref, id) async {
  final d = await ref.watch(apiProvider).get('/assets/$id/inventory');
  return d is Map<String, dynamic> ? d : null;
});

class _HardwareTab extends ConsumerWidget {
  const _HardwareTab(this.id);
  final String id;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = iw(context);
    final inv = ref.watch(inventoryProvider(id));
    return IwCard(
      child: inv.when(
        loading: () => const Center(child: Padding(padding: EdgeInsets.all(20), child: CircularProgressIndicator())),
        error: (e, _) => Text(errorText(e)),
        data: (d) {
          if (d == null) return Text('No hardware inventory yet. Refresh it from the web app (Hardware → Refresh).', style: TextStyle(color: c.mutedForeground));
          List<Map<String, dynamic>> list(String k) => (d[k] as List?)?.whereType<Map<String, dynamic>>().toList() ?? const [];
          Widget section(String title, List<Map<String, dynamic>> items, String Function(Map<String, dynamic>) line) => items.isEmpty
              ? const SizedBox.shrink()
              : Padding(
                  padding: const EdgeInsets.only(bottom: 14),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Eyebrow(title, size: 10),
                    const SizedBox(height: 6),
                    for (final i in items) Padding(padding: const EdgeInsets.symmetric(vertical: 2), child: Text(line(i), style: const TextStyle(fontSize: 13))),
                  ]),
                );
          return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('Hardware', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
            const SizedBox(height: 12),
            section('Processors', list('processors'), (p) => '${p['model'] ?? p['name'] ?? 'CPU'} · ${p['cores'] ?? '?'} cores'),
            section('GPUs', list('gpus'), (g) => '${g['model'] ?? g['name'] ?? 'GPU'}${g['memoryGiB'] != null ? ' · ${g['memoryGiB']} GB' : ''}${g['slot'] != null ? ' · ${g['slot']}' : ''} · ${g['health'] ?? ''}'),
            section('Memory', list('memory'), (m) => '${m['slot'] ?? m['name'] ?? 'DIMM'} · ${m['sizeGB'] ?? m['capacityGB'] ?? '?'} GB ${m['type'] ?? ''}'),
            section('Drives', list('drives'), (dr) => '${dr['model'] ?? dr['name'] ?? 'Drive'} · ${dr['sizeGB'] ?? dr['capacityGB'] ?? '?'} GB · ${dr['health'] ?? dr['status'] ?? ''}'),
            section('Power supplies', list('powerSupplies'), (p) => '${p['name'] ?? 'PSU'}${p['capacityW'] != null ? ' · ${p['capacityW']} W' : ''} · ${p['state'] == 'Absent' ? 'not detected by the BMC' : (p['health'] ?? '')}'),
            section('Network', list('network'), (n) => '${n['name'] ?? 'NIC'} · ${n['mac'] ?? ''}'),
            section('Firmware', list('firmware'), (f) => '${f['name'] ?? ''} ${f['version'] ?? ''}'),
            if (d['collectedAt'] != null) Text('Read from the server ${timeAgo(d['collectedAt'] as String?)}', style: TextStyle(fontSize: 12, color: c.mutedForeground)),
          ]);
        },
      ),
    );
  }
}

class _IpmiTab extends ConsumerWidget {
  const _IpmiTab(this.id);
  final String id;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = iw(context);
    final status = ref.watch(bmcStatusProvider(id));
    final sensors = ref.watch(sensorsProvider(id));
    return Column(children: [
      IwCard(
        child: status.when(
          loading: () => Row(children: [const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)), const SizedBox(width: 10), Text('Reading the BMC…', style: TextStyle(color: c.mutedForeground))]),
          error: (e, _) => Text(errorText(e), style: TextStyle(color: Iw.offline)),
          data: (s) => Row(children: [
            Icon(Icons.power_settings_new, color: s.powerState == 'on' ? Iw.online : s.powerState == 'off' ? Iw.offline : c.mutedForeground),
            const SizedBox(width: 10),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(s.powerState == 'on' ? 'Powered on' : s.powerState == 'off' ? 'Powered off' : 'Power state unknown', style: const TextStyle(fontWeight: FontWeight.w600)),
                Text([if (s.source != null) 'via ${s.source}', if (s.temperature != null) '${s.temperature!.round()} °C', if (s.powerConsumption != null) '${s.powerConsumption!.round()} W', if (s.error != null) s.error!, 'read ${timeAgo(s.lastUpdated)}'].join(' · '), style: TextStyle(fontSize: 12, color: c.mutedForeground)),
              ]),
            ),
            IconButton(onPressed: () => ref.invalidate(bmcStatusProvider(id)), icon: const Icon(Icons.refresh)),
          ]),
        ),
      ),
      const SizedBox(height: 12),
      IwCard(
        padding: EdgeInsets.zero,
        child: sensors.when(
          loading: () => const Padding(padding: EdgeInsets.all(20), child: Center(child: CircularProgressIndicator())),
          error: (e, _) => Padding(padding: const EdgeInsets.all(16), child: Text('Sensors not available: ${errorText(e)}', style: TextStyle(color: c.mutedForeground))),
          data: (list) => list.isEmpty
              ? Padding(padding: const EdgeInsets.all(16), child: Text('No sensor readings', style: TextStyle(color: c.mutedForeground)))
              : Column(children: [
                  Padding(padding: const EdgeInsets.fromLTRB(16, 14, 16, 6), child: Row(children: [const Expanded(child: Text('Sensors', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15))), Text('${list.length}', style: TextStyle(color: c.mutedForeground))])),
                  for (final s in [...list.where((s) => s.bad), ...list.where((s) => !s.bad)])
                    Container(
                      decoration: BoxDecoration(border: Border(top: BorderSide(color: c.border))),
                      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                      child: Row(children: [
                        Container(width: 8, height: 8, decoration: BoxDecoration(color: s.bad ? Iw.offline : Iw.online, shape: BoxShape.circle)),
                        const SizedBox(width: 10),
                        Expanded(child: Text(s.name, style: const TextStyle(fontSize: 14))),
                        Text([s.value, s.unit].where((v) => v.isNotEmpty).join(' '), style: TextStyle(fontWeight: FontWeight.w600, fontFamily: 'monospace', fontSize: 13, color: s.bad ? Iw.offline : c.foreground)),
                      ]),
                    ),
                ]),
        ),
      ),
    ]);
  }
}

final latestMetricsProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, id) async => (await ref.watch(apiProvider).get('/monitoring/assets/$id/latest')) as Map<String, dynamic>);

class _MonitoringTab extends ConsumerWidget {
  const _MonitoringTab(this.id);
  final String id;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = iw(context);
    final latest = ref.watch(latestMetricsProvider(id));
    return IwCard(
      child: latest.when(
        loading: () => const Center(child: Padding(padding: EdgeInsets.all(20), child: CircularProgressIndicator())),
        error: (e, _) => Text(errorText(e)),
        data: (m) {
          final entries = m.entries.where((e) => e.value is Map).toList();
          if (entries.isEmpty) return Text('No readings yet. Automatic collection runs every 5 minutes.', style: TextStyle(color: c.mutedForeground));
          return GridView.count(
            crossAxisCount: 2,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            childAspectRatio: 1.8,
            mainAxisSpacing: 10,
            crossAxisSpacing: 10,
            children: [
              for (final e in entries)
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(color: c.secondary.withValues(alpha: 0.5), borderRadius: BorderRadius.circular(10)),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Eyebrow(e.key, size: 10),
                    const Spacer(),
                    Text('${(e.value as Map)['value']} ${(e.value as Map)['unit'] ?? ''}', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w700)),
                    Text(timeAgo((e.value as Map)['timestamp'] as String?), style: TextStyle(fontSize: 11, color: c.mutedForeground)),
                  ]),
                ),
            ],
          );
        },
      ),
    );
  }
}

class _EventsTab extends ConsumerWidget {
  const _EventsTab(this.id);
  final String id;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = iw(context);
    final events = ref.watch(assetEventsProvider(id));
    return IwCard(
      padding: EdgeInsets.zero,
      child: events.when(
        loading: () => const Padding(padding: EdgeInsets.all(20), child: Center(child: CircularProgressIndicator())),
        error: (e, _) => Padding(padding: const EdgeInsets.all(16), child: Text(errorText(e))),
        data: (p) => p.items.isEmpty
            ? Padding(padding: const EdgeInsets.all(16), child: Text('No events yet', style: TextStyle(color: c.mutedForeground)))
            : Column(children: [
                for (var i = 0; i < p.items.length; i++)
                  Container(
                    decoration: BoxDecoration(border: i == 0 ? null : Border(top: BorderSide(color: c.border))),
                    padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
                    child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      SeverityPill(p.items[i].severity),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(p.items[i].message, style: const TextStyle(fontSize: 14)),
                          const SizedBox(height: 3),
                          Text('${p.items[i].source} · ${dateTime(p.items[i].occurredAt)}', style: TextStyle(fontSize: 12, color: c.mutedForeground)),
                        ]),
                      ),
                    ]),
                  ),
              ]),
      ),
    );
  }
}

class _ConsoleTab extends StatelessWidget {
  const _ConsoleTab(this.id, this.canOperate);
  final String id;
  final bool canOperate;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    return IwCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Text('Console', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
        const SizedBox(height: 6),
        Text("The server's screen, keyboard and mouse. IronWatch picks the way in: its own VNC console when the BMC has one (Dell iDRAC), otherwise the BMC's own HTML5 console, signed in with the saved login.", style: TextStyle(fontSize: 13, color: c.mutedForeground)),
        const SizedBox(height: 14),
        IwButton('Open console', icon: Icons.monitor_outlined, filled: true, onTap: canOperate ? () => context.push('/console/$id') : null),
      ]),
    );
  }
}

class _CredentialsTab extends StatelessWidget {
  const _CredentialsTab(this.a);
  final Asset a;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    return IwCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Text('Credentials', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
        const SizedBox(height: 10),
        if (a.credentials.isEmpty) Text('No credentials yet — this asset can only be pinged. Add Redfish (preferred) or IPMI on the web app.', style: TextStyle(fontSize: 13, color: c.mutedForeground)),
        for (final cr in a.credentials)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 6),
            child: Row(children: [
              Icon(Icons.key, size: 16, color: c.primary),
              const SizedBox(width: 10),
              Expanded(child: Text('${cr['type']}${cr['username'] != null ? ' · ${cr['username']}' : ''}${cr['port'] != null ? ' · port ${cr['port']}' : ''}', style: const TextStyle(fontSize: 14))),
              if (cr['isDefault'] == true) Text('default', style: TextStyle(fontSize: 11, color: c.mutedForeground)),
            ]),
          ),
        const SizedBox(height: 6),
        Text('Passwords are never shown; add or change credentials on the web app.', style: TextStyle(fontSize: 12, color: c.mutedForeground)),
      ]),
    );
  }
}
