import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/chrome.dart';
import '../../app/theme.dart';
import '../../core/repo.dart';
import '../widgets.dart';

/// The web's Locations page on a phone: one card per data center with devices up / down and rack space.
class LocationsScreen extends ConsumerWidget {
  const LocationsScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final locations = ref.watch(locationsProvider);
    final overview = ref.watch(dashboardProvider).valueOrNull;
    return AppChrome(
      child: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(locationsProvider);
          ref.invalidate(dashboardProvider);
          await ref.read(locationsProvider.future);
        },
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 18, 16, 24), children: [
          const PageTitle('Locations', subtitle: 'Data centers, racks and what sits in them'),
          const SizedBox(height: 16),
          AsyncBody<List<Map<String, dynamic>>>(
            value: locations,
            onRetry: () => ref.invalidate(locationsProvider),
            emptyWhen: (l) => l.isEmpty,
            emptyText: 'No locations yet. Add one on the web app (Locations → Add).',
            builder: (list) => Column(children: [
              for (final l in list)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _LocationCard(l, overview?.locations.where((o) => o['id'] == l['id']).firstOrNull),
                ),
            ]),
          ),
        ]),
      ),
    );
  }
}

class _LocationCard extends StatelessWidget {
  const _LocationCard(this.l, this.stats);
  final Map<String, dynamic> l;
  final Map<String, dynamic>? stats;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    final devices = (stats?['devices'] ?? l['deviceCount'] ?? l['_count']?['assets'] ?? 0) as num;
    final up = (stats?['up'] ?? 0) as num;
    final down = (stats?['down'] ?? 0) as num;
    final racks = (stats?['racks'] ?? l['_count']?['racks'] ?? 0) as num;
    final rackPct = stats?['rackPercent'] as num?;
    return IwCard(
      onTap: () => context.go('/servers?datacenter=${Uri.encodeComponent(l['name']?.toString() ?? '')}'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Container(width: 40, height: 40, decoration: BoxDecoration(color: c.primary.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(10)), child: Icon(Icons.location_city_outlined, color: c.primary)),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(l['name']?.toString() ?? '', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
              Text([l['city'], l['country'], l['address']].where((v) => v != null && v.toString().isNotEmpty).join(', '), style: TextStyle(fontSize: 12, color: c.mutedForeground)),
            ]),
          ),
          if (down > 0) Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3), decoration: BoxDecoration(color: Iw.offline.withValues(alpha: 0.15), borderRadius: BorderRadius.circular(999)), child: Text('$down down', style: const TextStyle(color: Iw.offline, fontSize: 11, fontWeight: FontWeight.w700))),
        ]),
        const SizedBox(height: 14),
        Row(children: [
          Expanded(child: KV('Devices', '$devices')),
          Expanded(child: KV('Up', '$up')),
          Expanded(child: KV('Racks', '$racks')),
          Expanded(child: KV('Rack space', rackPct == null ? '—' : '${rackPct.round()} %')),
        ]),
        if (rackPct != null) ...[
          const SizedBox(height: 10),
          ClipRRect(borderRadius: BorderRadius.circular(4), child: LinearProgressIndicator(value: rackPct / 100, minHeight: 6, backgroundColor: c.border, color: c.primary)),
        ],
      ]),
    );
  }
}
