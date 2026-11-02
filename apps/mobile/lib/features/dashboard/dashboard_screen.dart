import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart' hide TextDirection;

import '../../app/chrome.dart';
import '../../app/theme.dart';
import '../../core/auth.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../../core/repo.dart';
import '../widgets.dart';

final recentAssetsProvider = FutureProvider.autoDispose<List<Asset>>((ref) async {
  ref.watch(authProvider.select((a) => a.currentOrgId));
  final data = await ref.watch(apiProvider).get('/assets/recent', query: {'limit': 5});
  return (data as List).whereType<Map<String, dynamic>>().map(Asset.new).toList();
});

/// The web's Command center, panel for panel: greeting, quick actions, ticker, stat cards, DC agents, system overview,
/// security banner, fleet radar, locations, fleet health, servers, open alerts.
class DashboardScreen extends ConsumerWidget {
  const DashboardScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = iw(context);
    final overview = ref.watch(dashboardProvider);
    final stats = ref.watch(assetStatsProvider).valueOrNull;
    final recent = ref.watch(recentAssetsProvider).valueOrNull ?? const <Asset>[];
    final openAlerts = ref.watch(alertsProvider(const AlertQuery(status: 'OPEN'))).valueOrNull?.items ?? const <AlertEvent>[];
    final user = ref.watch(authProvider).user;
    final now = DateTime.now();
    final hour = now.hour;
    final greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    final first = (user?.name ?? '').split(' ').first;

    return AppChrome(
      child: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(dashboardProvider);
          ref.invalidate(assetStatsProvider);
          ref.invalidate(recentAssetsProvider);
          ref.invalidate(alertsProvider);
          await ref.read(dashboardProvider.future);
        },
        child: AsyncBody<DashboardOverview>(
          value: overview,
          onRetry: () => ref.invalidate(dashboardProvider),
          builder: (d) {
            final byStatus = (stats?['byStatus'] as Map?)?.cast<String, dynamic>() ?? const {};
            int st(String k) => (byStatus[k] as num?)?.toInt() ?? 0;
            final devices = d.fleetInt('devices');
            final online = st('ONLINE');
            final offline = st('OFFLINE');
            final degraded = st('DEGRADED');
            final critical = st('CRITICAL');
            final maint = st('MAINTENANCE');
            final upPct = devices == 0 ? 0 : (online * 100 / devices).round();
            final sec = d.security;
            return ListView(padding: const EdgeInsets.fromLTRB(16, 20, 16, 24), children: [
              Eyebrow('Command center', color: c.primary, size: 12),
              const SizedBox(height: 6),
              Text('$greeting${first.isEmpty ? '' : ', $first'}', style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w700, height: 1.1)),
              const SizedBox(height: 6),
              Text('${DateFormat('EEEE, d MMMM').format(now)} · ${DateFormat('HH:mm').format(now)} · $devices server${devices == 1 ? '' : 's'} under watch', style: TextStyle(fontSize: 15, color: c.mutedForeground)),
              const SizedBox(height: 18),
              Row(children: [
                Expanded(child: _QuickAction('Servers', Icons.dns_outlined, onTap: () => context.go('/servers'))),
                const SizedBox(width: 10),
                Expanded(child: _QuickAction('Inventory', Icons.inventory_2_outlined, onTap: () => context.go('/inventory'))),
                const SizedBox(width: 10),
                Expanded(child: _QuickAction('NOC wall', Icons.monitor_outlined, gradient: true, onTap: () => context.go('/noc'))),
              ]),
              const SizedBox(height: 14),
              if (d.activity.isNotEmpty) _Ticker(d.activity),
              const SizedBox(height: 14),
              GridView.count(
                crossAxisCount: 2,
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                mainAxisSpacing: 12,
                crossAxisSpacing: 12,
                childAspectRatio: 1.08,
                children: [
                  _Stat('Servers', '$devices', Icons.dns_outlined, c.primary, '${d.fleetInt('rented')} rented · ${d.fleetInt('customers')} customers', onTap: () => context.go('/servers')),
                  _Stat('Online', '$online', Icons.check_circle_outline, Iw.neonGreen, '$offline offline', onTap: () => context.go('/servers?status=ONLINE')),
                  _Stat('Needs attention', '${critical + degraded}', Icons.warning_amber_outlined, c.primary, '$critical critical · $degraded degraded', onTap: () => context.go('/servers?status=DEGRADED')),
                  _Stat('Open alerts', '${d.fleetInt('openAlerts')}', Icons.notifications_none, Iw.neonRed, 'across all servers', alarm: d.fleetInt('openAlerts') > 0, onTap: () => context.go('/alerts')),
                ],
              ),
              const SizedBox(height: 14),
              HoloPanel(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Icon(Icons.cell_tower, size: 16, color: c.primary),
                    const SizedBox(width: 8),
                    Eyebrow('DC agents', color: c.primary, size: 12),
                    const Spacer(),
                    if ((d.agents['offline'] as List?)?.isNotEmpty == true) _Chip('${(d.agents['offline'] as List).length} offline', Iw.neonRed),
                  ]),
                  const SizedBox(height: 10),
                  Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                    Text('${d.agents['online'] ?? 0}/${d.agents['total'] ?? 0}', style: const TextStyle(fontSize: 34, fontWeight: FontWeight.w700, height: 1)),
                    const SizedBox(width: 10),
                    Padding(padding: const EdgeInsets.only(bottom: 4), child: Text('agents online', style: TextStyle(fontSize: 15, color: c.mutedForeground))),
                  ]),
                  const SizedBox(height: 6),
                  Text(
                    '${d.agents['devices'] ?? 0} devices reached through agents${(d.agents['offline'] as List?)?.isNotEmpty == true ? ' · offline: ${(d.agents['offline'] as List).map((a) => a['name']).join(', ')}' : ''}',
                    style: TextStyle(fontSize: 13, color: c.mutedForeground),
                  ),
                ]),
              ),
              const SizedBox(height: 14),
              HoloPanel(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [Icon(Icons.speed_outlined, size: 16, color: c.primary), const SizedBox(width: 8), Eyebrow('System overview', color: c.primary, size: 12)]),
                  const SizedBox(height: 10),
                  Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                    Text('$devices', style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w700, height: 1)),
                    const SizedBox(width: 8),
                    Padding(padding: const EdgeInsets.only(bottom: 3), child: Text('managed devices', style: TextStyle(fontSize: 15, color: c.mutedForeground))),
                  ]),
                  const SizedBox(height: 10),
                  Wrap(spacing: 8, runSpacing: 8, children: [
                    _Chip('Customers ${d.fleetInt('customers')}', null),
                    _Chip('Rented ${d.fleetInt('rented')}', null),
                    _Chip('Suspended ${d.fleetInt('suspended')}', null),
                    _Chip('Alerts / 24 h ${d.fleetInt('alerts24h')}', Iw.neonRed),
                    _Chip('⚡ ${(d.fleet['powerA'] as num?)?.toStringAsFixed(0) ?? 0} A', Iw.neonAmber),
                  ]),
                ]),
              ),
              if (sec != null && ((sec['serious'] as num?) ?? 0) > 0) ...[
                const SizedBox(height: 14),
                HoloPanel(
                  alarm: true,
                  onTap: () => context.go('/security'),
                  child: Row(children: [
                    Icon(Icons.gpp_maybe_outlined, color: Iw.neonRed, size: 28),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        const Text('Make IronWatch safer', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
                        const SizedBox(height: 2),
                        Text.rich(TextSpan(children: [
                          const TextSpan(text: 'There are '),
                          TextSpan(text: '${sec['serious']} serious threats', style: TextStyle(color: Iw.neonRed, fontWeight: FontWeight.w700)),
                          TextSpan(text: ' and ${sec['warnings']} warnings.'),
                        ]), style: TextStyle(fontSize: 13, color: c.mutedForeground)),
                      ]),
                    ),
                    const SizedBox(width: 8),
                    _CyanButton('Review the checklist', onTap: () => context.go('/security')),
                  ]),
                ),
              ],
              const SizedBox(height: 14),
              HoloPanel(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Eyebrow('Fleet radar', color: c.primary, size: 12),
                  const SizedBox(height: 8),
                  Center(child: SizedBox(width: 240, height: 240, child: CustomPaint(painter: _RadarPainter(d.locations, upPct, c.primary)))),
                  const SizedBox(height: 6),
                  Center(child: Text('${d.locations.length} location${d.locations.length == 1 ? '' : 's'} · $online/$devices devices up', style: TextStyle(fontSize: 13, color: c.mutedForeground))),
                ]),
              ),
              const SizedBox(height: 14),
              _Panel(
                title: 'Locations',
                icon: Icons.location_on_outlined,
                action: 'All locations',
                onAction: () => context.go('/locations'),
                child: Column(children: [
                  Row(children: [Expanded(child: Eyebrow('Location', size: 10)), Expanded(child: Eyebrow('Rack space', size: 10))]),
                  const SizedBox(height: 8),
                  for (final l in d.locations)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 6),
                      child: Row(children: [
                        Expanded(child: Row(children: [Icon(Icons.dns_outlined, size: 16, color: c.mutedForeground), const SizedBox(width: 8), Text(l['name']?.toString() ?? '', style: const TextStyle(fontWeight: FontWeight.w600))])),
                        Expanded(
                          child: Row(children: [
                            Text(l['rackPercent'] == null ? '—' : '${(l['rackPercent'] as num).round()} %', style: TextStyle(color: c.mutedForeground)),
                            const SizedBox(width: 10),
                            Expanded(child: ClipRRect(borderRadius: BorderRadius.circular(4), child: LinearProgressIndicator(value: ((l['rackPercent'] as num?) ?? 0) / 100, minHeight: 6, backgroundColor: c.border, color: c.primary))),
                          ]),
                        ),
                      ]),
                    ),
                  if (d.locations.isEmpty) Text('No locations yet', style: TextStyle(color: c.mutedForeground)),
                ]),
              ),
              const SizedBox(height: 14),
              _Panel(
                title: 'Fleet health',
                icon: Icons.monitor_heart_outlined,
                child: Column(children: [
                  SizedBox(
                    width: 150,
                    height: 150,
                    child: CustomPaint(
                      painter: _DonutPainter([(online, Iw.online), (degraded, Iw.degraded), (critical, Iw.critical), (offline, Iw.offline), (maint, Iw.maintenance)], c.border),
                      child: Center(
                        child: Column(mainAxisSize: MainAxisSize.min, children: [
                          Text('$upPct%', style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w700, height: 1)),
                          Eyebrow('Online', size: 10),
                        ]),
                      ),
                    ),
                  ),
                  const SizedBox(height: 16),
                  for (final (label, n, color) in [('Online', online, Iw.online), ('Degraded', degraded, Iw.degraded), ('Critical', critical, Iw.critical), ('Offline', offline, Iw.offline), ('Maintenance', maint, Iw.maintenance)])
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 5),
                      child: Row(children: [
                        Container(width: 8, height: 8, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
                        const SizedBox(width: 10),
                        Expanded(child: Text(label)),
                        Text('$n', style: const TextStyle(fontWeight: FontWeight.w600)),
                        const SizedBox(width: 10),
                        SizedBox(width: 56, child: ClipRRect(borderRadius: BorderRadius.circular(4), child: LinearProgressIndicator(value: devices == 0 ? 0 : n / devices, minHeight: 4, backgroundColor: c.border, color: color))),
                      ]),
                    ),
                ]),
              ),
              const SizedBox(height: 14),
              _Panel(
                title: 'Servers',
                icon: Icons.dns_outlined,
                action: 'All servers',
                onAction: () => context.go('/servers'),
                child: Column(children: [
                  for (final a in recent)
                    InkWell(
                      onTap: () => context.go('/servers/${a.id}'),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(vertical: 8),
                        child: Row(children: [
                          StatusDot(a.status, size: 8),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text(a.title, style: const TextStyle(fontWeight: FontWeight.w600)),
                              Text(a.subtitle, style: TextStyle(fontSize: 12, color: c.mutedForeground)),
                            ]),
                          ),
                        ]),
                      ),
                    ),
                  if (recent.isEmpty) Text('No servers yet', style: TextStyle(color: c.mutedForeground)),
                ]),
              ),
              const SizedBox(height: 14),
              _Panel(
                title: 'Open alerts',
                icon: Icons.notifications_none,
                action: 'View all',
                onAction: () => context.go('/alerts'),
                child: Column(children: [
                  for (final a in openAlerts.take(5))
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 8),
                      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        SeverityPill(a.severity),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(a.ruleName, style: const TextStyle(fontWeight: FontWeight.w600)),
                            Text('${a.assetName} — ${a.message}', style: TextStyle(fontSize: 12, color: c.mutedForeground)),
                          ]),
                        ),
                        Text(timeAgo(a.createdAt), style: TextStyle(fontSize: 11, color: c.mutedForeground)),
                      ]),
                    ),
                  if (openAlerts.isEmpty) Text('No open alerts', style: TextStyle(color: c.mutedForeground)),
                ]),
              ),
            ]);
          },
        ),
      ),
    );
  }
}

class _QuickAction extends StatelessWidget {
  const _QuickAction(this.label, this.icon, {this.gradient = false, required this.onTap});
  final String label;
  final IconData icon;
  final bool gradient;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    return InkWell(
      borderRadius: BorderRadius.circular(12),
      onTap: onTap,
      child: Container(
        height: 56,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(12),
          gradient: gradient ? LinearGradient(colors: [c.primary, hsl(252, 85, 70)]) : null,
          color: gradient ? null : c.card.withValues(alpha: 0.7),
          border: gradient ? null : Border.all(color: c.border),
          boxShadow: gradient ? [BoxShadow(color: c.primary.withValues(alpha: 0.45), blurRadius: 24, spreadRadius: -4)] : null,
        ),
        child: Row(children: [
          Icon(icon, size: 18, color: gradient ? c.primaryForeground : c.primary),
          const SizedBox(width: 8),
          Expanded(child: Text(label, style: TextStyle(fontWeight: FontWeight.w600, fontSize: 14, color: gradient ? c.primaryForeground : c.foreground))),
        ]),
      ),
    );
  }
}

class _Ticker extends StatelessWidget {
  const _Ticker(this.items);
  final List<Map<String, dynamic>> items;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    return Container(
      height: 36,
      decoration: BoxDecoration(borderRadius: BorderRadius.circular(999), color: c.card.withValues(alpha: 0.6), border: Border.all(color: c.border)),
      child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 14), children: [
        for (final a in items.take(8))
          Row(children: [
            Container(width: 6, height: 6, decoration: BoxDecoration(color: c.primary, shape: BoxShape.circle)),
            const SizedBox(width: 8),
            Text(a['label']?.toString() ?? '', style: TextStyle(fontSize: 13, color: c.primary, height: 2.6)),
            Text('  · ${a['actor'] ?? ''}', style: TextStyle(fontSize: 13, color: c.mutedForeground, height: 2.6)),
            const SizedBox(width: 28),
          ]),
      ]),
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat(this.label, this.value, this.icon, this.color, this.sub, {this.alarm = false, this.onTap});
  final String label;
  final String value;
  final IconData icon;
  final Color color;
  final String sub;
  final bool alarm;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    return HoloPanel(
      alarm: alarm,
      onTap: onTap,
      padding: const EdgeInsets.all(14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(child: Eyebrow(label, color: alarm ? Iw.neonRed : c.primary, size: 11)),
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(color: color.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(10)),
            child: Icon(icon, size: 18, color: color),
          ),
        ]),
        const Spacer(),
        Text(value, style: TextStyle(fontSize: 38, fontWeight: FontWeight.w700, height: 1, color: color, shadows: [Shadow(color: color.withValues(alpha: 0.55), blurRadius: 18)])),
        const SizedBox(height: 8),
        Text(sub, style: TextStyle(fontSize: 13, color: c.mutedForeground), maxLines: 1, overflow: TextOverflow.ellipsis),
      ]),
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip(this.text, this.color);
  final String text;
  final Color? color;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    final col = color ?? c.foreground;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(color: (color ?? c.secondary).withValues(alpha: color == null ? 1 : 0.15), borderRadius: BorderRadius.circular(999), border: Border.all(color: col.withValues(alpha: color == null ? 0 : 0.3))),
      child: Text(text, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: col)),
    );
  }
}

class _CyanButton extends StatelessWidget {
  const _CyanButton(this.text, {required this.onTap});
  final String text;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    return InkWell(
      borderRadius: BorderRadius.circular(10),
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: BoxDecoration(color: c.primary, borderRadius: BorderRadius.circular(10)),
        child: Text(text, style: TextStyle(fontWeight: FontWeight.w700, fontSize: 13, color: c.primaryForeground)),
      ),
    );
  }
}

/// A plain glass panel with the web's "title … action →" header row
class _Panel extends StatelessWidget {
  const _Panel({required this.title, required this.icon, required this.child, this.action, this.onAction});
  final String title;
  final IconData icon;
  final Widget child;
  final String? action;
  final VoidCallback? onAction;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    return IwCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(icon, size: 16, color: c.primary),
          const SizedBox(width: 8),
          Expanded(child: Text(title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15))),
          if (action != null)
            InkWell(
              onTap: onAction,
              child: Row(children: [Text(action!, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: c.primary)), const SizedBox(width: 2), Icon(Icons.north_east, size: 12, color: c.primary)]),
            ),
        ]),
        const SizedBox(height: 10),
        child,
      ]),
    );
  }
}

class _RadarPainter extends CustomPainter {
  _RadarPainter(this.locations, this.upPct, this.primary);
  final List<Map<String, dynamic>> locations;
  final int upPct;
  final Color primary;
  @override
  void paint(Canvas canvas, Size size) {
    final center = size.center(Offset.zero);
    final r = size.width / 2 - 4;
    final ring = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1
      ..color = primary.withValues(alpha: 0.25);
    for (final f in [1.0, 0.66, 0.33]) {
      canvas.drawCircle(center, r * f, ring);
    }
    canvas.drawLine(Offset(center.dx - r, center.dy), Offset(center.dx + r, center.dy), ring);
    canvas.drawLine(Offset(center.dx, center.dy - r), Offset(center.dx, center.dy + r), ring);
    final sweep = Paint()..shader = SweepGradient(colors: [primary.withValues(alpha: 0), primary.withValues(alpha: 0.35)], startAngle: 0, endAngle: math.pi / 3).createShader(Rect.fromCircle(center: center, radius: r));
    canvas.drawPath(Path()..moveTo(center.dx, center.dy)..arcTo(Rect.fromCircle(center: center, radius: r), -math.pi / 6, math.pi / 3, false)..close(), sweep);
    final fill = Paint()..color = primary.withValues(alpha: 0.06);
    canvas.drawCircle(center, r, fill);
    // One blip per location, red when something there is down
    for (var i = 0; i < locations.length; i++) {
      final l = locations[i];
      final angle = -math.pi / 2 + i * (2 * math.pi / math.max(locations.length, 3));
      final dist = r * 0.55;
      final p = center + Offset(math.cos(angle), math.sin(angle)) * dist;
      final down = ((l['down'] as num?) ?? 0) > 0;
      canvas.drawCircle(p, 5, Paint()..color = down ? Iw.neonRed : Iw.neonGreen);
      final tp = TextPainter(text: TextSpan(text: l['name']?.toString() ?? '', style: const TextStyle(fontSize: 11, color: Colors.white)), textDirection: TextDirection.ltr)..layout();
      tp.paint(canvas, p + const Offset(8, -7));
    }
    final big = TextPainter(text: TextSpan(text: '$upPct%', style: TextStyle(fontSize: 30, fontWeight: FontWeight.w700, color: upPct == 100 ? Iw.neonGreen : Iw.neonRed)), textDirection: TextDirection.ltr)..layout();
    big.paint(canvas, center - Offset(big.width / 2, big.height / 2 + 6));
    final up = TextPainter(text: TextSpan(text: 'UP', style: TextStyle(fontSize: 10, letterSpacing: 2, color: Colors.white.withValues(alpha: 0.7))), textDirection: TextDirection.ltr)..layout();
    up.paint(canvas, center - Offset(up.width / 2, -big.height / 2 + 4));
  }

  @override
  bool shouldRepaint(_RadarPainter old) => old.upPct != upPct || old.locations != locations;
}

class _DonutPainter extends CustomPainter {
  _DonutPainter(this.parts, this.track);
  final List<(int, Color)> parts;
  final Color track;
  @override
  void paint(Canvas canvas, Size size) {
    final rect = Rect.fromLTWH(8, 8, size.width - 16, size.height - 16);
    final stroke = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 10
      ..strokeCap = StrokeCap.butt;
    canvas.drawArc(rect, 0, 2 * math.pi, false, stroke..color = track);
    final total = parts.fold<int>(0, (s, p) => s + p.$1);
    if (total == 0) return;
    var start = -math.pi / 2;
    for (final (n, color) in parts) {
      if (n == 0) continue;
      final sweep = 2 * math.pi * n / total;
      canvas.drawArc(rect, start, sweep - 0.02, false, stroke..color = color);
      start += sweep;
    }
  }

  @override
  bool shouldRepaint(_DonutPainter old) => true;
}
