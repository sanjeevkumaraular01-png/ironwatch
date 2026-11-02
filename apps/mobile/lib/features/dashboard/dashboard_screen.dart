import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/theme.dart';
import '../../core/auth.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../../core/repo.dart';
import '../widgets.dart';

/// The fleet at a glance: up/down, open alerts, agents, locations, biggest power draws, recent activity.
class DashboardScreen extends ConsumerWidget {
  const DashboardScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final overview = ref.watch(dashboardProvider);
    final org = ref.watch(authProvider).currentOrg;
    return Scaffold(
      appBar: AppBar(title: Text(org?.name ?? 'Dashboard')),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(dashboardProvider.future),
        child: AsyncBody<DashboardOverview>(
          value: overview,
          onRetry: () => ref.invalidate(dashboardProvider),
          builder: (d) => ListView(
            padding: const EdgeInsets.all(16),
            children: [
              GridView.count(
                crossAxisCount: 2,
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                mainAxisSpacing: 10,
                crossAxisSpacing: 10,
                childAspectRatio: 1.7,
                children: [
                  _Stat('Servers', '${d.fleetInt('devices')}', Icons.dns_outlined, onTap: () => context.go('/servers')),
                  _Stat('Up', '${d.fleetInt('up')}', Icons.check_circle_outline, color: IwColors.online),
                  _Stat('Down', '${d.fleetInt('down')}', Icons.error_outline, color: d.fleetInt('down') > 0 ? IwColors.offline : null, onTap: () => context.go('/servers?status=OFFLINE')),
                  _Stat('Open alerts', '${d.fleetInt('openAlerts')}', Icons.notifications_active_outlined, color: d.fleetInt('openAlerts') > 0 ? IwColors.degraded : null, onTap: () => context.go('/alerts')),
                ],
              ),
              const SizedBox(height: 10),
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Row(children: [
                    const Icon(Icons.hub_outlined, color: IwColors.accent),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text('DC agents: ${d.agents['online'] ?? 0} of ${d.agents['total'] ?? 0} online', style: const TextStyle(fontWeight: FontWeight.w600)),
                        if ((d.agents['offline'] as List?)?.isNotEmpty == true)
                          Text('Offline: ${(d.agents['offline'] as List).map((a) => a['name']).join(', ')}', style: const TextStyle(color: IwColors.offline, fontSize: 12)),
                      ]),
                    ),
                    if (d.fleetInt('powerW') > 0) Text('${(d.fleetInt('powerW') / 1000).toStringAsFixed(1)} kW', style: const TextStyle(fontWeight: FontWeight.w700)),
                  ]),
                ),
              ),
              if (d.locations.isNotEmpty) ...[
                const SectionTitle('Locations'),
                Card(
                  child: Column(children: [
                    for (final l in d.locations)
                      ListTile(
                        dense: true,
                        leading: const Icon(Icons.location_city_outlined),
                        title: Text(l['name']?.toString() ?? ''),
                        subtitle: Text('${l['devices']} devices · ${l['up']} up · ${l['down']} down'),
                        trailing: (l['down'] as num? ?? 0) > 0 ? const Icon(Icons.warning_amber_rounded, color: IwColors.offline) : null,
                      ),
                  ]),
                ),
              ],
              if (d.topPower.isNotEmpty) ...[
                const SectionTitle('Biggest power draws'),
                Card(
                  child: Column(children: [
                    for (final p in d.topPower)
                      ListTile(
                        dense: true,
                        title: Text(p['hostname']?.toString() ?? '—'),
                        subtitle: Text(p['model']?.toString() ?? ''),
                        trailing: Text('${p['watts']} W', style: const TextStyle(fontWeight: FontWeight.w600)),
                        onTap: () => context.go('/servers/${p['id']}'),
                      ),
                  ]),
                ),
              ],
              if (d.activity.isNotEmpty) ...[
                const SectionTitle('Recent activity'),
                Card(
                  child: Column(children: [
                    for (final a in d.activity.take(10))
                      ListTile(
                        dense: true,
                        leading: Icon(Icons.circle, size: 10, color: _tone(a['tone']?.toString())),
                        title: Text(a['label']?.toString() ?? ''),
                        subtitle: Text('${a['actor'] ?? ''}${a['target'] != null ? ' · ${a['target']}' : ''} · ${timeAgo(a['at']?.toString())}'),
                      ),
                  ]),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Color _tone(String? t) => switch (t) { 'good' => IwColors.online, 'warn' => IwColors.degraded, 'bad' => IwColors.offline, _ => IwColors.accent };
}

class _Stat extends StatelessWidget {
  const _Stat(this.label, this.value, this.icon, {this.color, this.onTap});
  final String label;
  final String value;
  final IconData icon;
  final Color? color;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    return Card(
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
            Row(children: [Icon(icon, size: 18, color: color ?? IwColors.muted), const SizedBox(width: 6), Text(label, style: const TextStyle(fontSize: 12, color: IwColors.muted))]),
            Text(value, style: TextStyle(fontSize: 26, fontWeight: FontWeight.w700, color: color)),
          ]),
        ),
      ),
    );
  }
}
