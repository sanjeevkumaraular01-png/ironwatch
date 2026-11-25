import 'package:flutter/material.dart';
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

/// The web's Security page on a phone: login attacks on IronWatch and on the servers' BMCs, where they come
/// from, the incidents, the recent events, and the blocked and trusted addresses. Same API, same words.
class SecurityScreen extends ConsumerStatefulWidget {
  const SecurityScreen({super.key});
  @override
  ConsumerState<SecurityScreen> createState() => _SecurityScreenState();
}

const _tabs = ['Overview', 'Events', 'Blocked IPs', 'Trusted'];
const _periods = [(24, '24 h'), (168, '7 days'), (720, '30 days')];

/// The web's names for event types
const securityTypeLabel = <String, String>{
  'LOGIN_FAILED': 'Failed login',
  'LOGIN_LOCKED': 'Locked account',
  'BRUTE_FORCE': 'Brute force',
  'PASSWORD_SPRAY': 'Password spraying',
  'DISTRIBUTED_ATTACK': 'Distributed attack',
  'API_SCAN': 'Scanning',
  'BLOCKED_REQUEST': 'Blocked request',
  'BMC_LOGIN_FAILED': 'BMC failed login',
  'BMC_LOGIN_SUCCESS': 'BMC login',
  'BMC_BRUTE_FORCE': 'BMC brute force',
  'BMC_SUSPICIOUS_LOGIN': 'Login after failures',
  'IP_BLOCKED': 'IP blocked',
  'IP_UNBLOCKED': 'IP unblocked',
};

String typeLabel(String type) => securityTypeLabel[type] ?? type;

/// IPv4, or something that looks like IPv6 (the API checks properly)
bool looksLikeIp(String v) => RegExp(r'^(\d{1,3}\.){3}\d{1,3}$').hasMatch(v.trim()) || (v.contains(':') && RegExp(r'^[0-9a-fA-F:]+$').hasMatch(v.trim()));

class _SecurityScreenState extends ConsumerState<SecurityScreen> {
  int _tab = 0;
  int _hours = 24;
  String? _source;
  String? _type;
  int _page = 1;

  SecurityEventsQuery get _eventsQuery => SecurityEventsQuery(source: _source, type: _type, page: _page);

  /// Blocking and trusting need an organization admin (the API checks too); members and viewers only look
  bool get _canAct {
    final a = ref.read(authProvider);
    final role = a.currentOrg?.role;
    return a.user?.isSuperAdmin == true || !(role == 'MEMBER' || role == 'VIEWER' || role == 'CUSTOMER');
  }

  Future<void> _refresh() async {
    switch (_tab) {
      case 0:
        ref.invalidate(securitySummaryProvider(_hours));
        await ref.read(securitySummaryProvider(_hours).future);
      case 1:
        ref.invalidate(securityEventsProvider(_eventsQuery));
        await ref.read(securityEventsProvider(_eventsQuery).future);
      case 2:
        ref.invalidate(blockedIpsProvider);
        await ref.read(blockedIpsProvider.future);
      default:
        ref.invalidate(trustedIpsProvider);
        ref.invalidate(myIpProvider);
        await ref.read(trustedIpsProvider.future);
    }
  }

  /// Everything that shows blocked state is reloaded after a block or unblock
  void _blockedChanged() {
    ref.invalidate(blockedIpsProvider);
    ref.invalidate(securitySummaryProvider);
    ref.invalidate(ipDetailProvider);
  }

  Future<bool> _call(Future<dynamic> Function(ApiClient api) fn, String done) async {
    try {
      await fn(ref.read(apiProvider));
      if (mounted) toast(context, done);
      return true;
    } catch (e) {
      if (mounted) toast(context, ApiClient.describe(e).message, error: true);
      return false;
    }
  }

  Future<void> _block(String ip, String reason, int? minutes) async {
    if (await _call((api) => api.post('/security/blocked', data: {'ip': ip, 'reason': reason, if (minutes != null) 'minutes': minutes}), 'Blocked $ip')) _blockedChanged();
  }

  Future<void> _unblock(String ip) async {
    if (await _call((api) => api.delete('/security/blocked/$ip'), 'Unblocked $ip')) _blockedChanged();
  }

  Future<void> _trust(String cidr, String? note) async {
    if (await _call((api) => api.post('/security/trusted', data: {'cidr': cidr, if (note != null && note.isNotEmpty) 'note': note}), 'Trusted $cidr')) {
      ref.invalidate(trustedIpsProvider);
      ref.invalidate(myIpProvider);
      _blockedChanged();
    }
  }

  Future<void> _untrust(TrustedIp t) async {
    if (await _call((api) => api.delete('/security/trusted/${t.id}'), 'No longer trusted: ${t.cidr}')) {
      ref.invalidate(trustedIpsProvider);
      ref.invalidate(myIpProvider);
    }
  }

  void _openIp(String ip) {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => DraggableScrollableSheet(
        expand: false,
        initialChildSize: 0.75,
        maxChildSize: 0.95,
        builder: (sheetContext, controller) => _IpSheet(ip: ip, canAct: _canAct, scroll: controller, onBlock: (reason, minutes) => _block(ip, reason, minutes), onUnblock: () => _unblock(ip)),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    return AppChrome(
      child: RefreshIndicator(
        onRefresh: _refresh,
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 18, 16, 24), children: [
          const PageTitle('Security', subtitle: "Login attacks on IronWatch and on your servers' BMCs, and where they come from."),
          const SizedBox(height: 16),
          PillTabs(tabs: _tabs, selected: _tab, onSelect: (i) => setState(() => _tab = i)),
          const SizedBox(height: 14),
          switch (_tab) {
            0 => _overview(c),
            1 => _events(c),
            2 => _blocked(c),
            _ => _trusted(c),
          },
        ]),
      ),
    );
  }

  // ── Overview ──────────────────────────────────────────────────────────────

  Widget _overview(IwColorsOf c) {
    final value = ref.watch(securitySummaryProvider(_hours));
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        for (final (hours, label) in _periods)
          Padding(
            padding: const EdgeInsets.only(right: 8),
            child: _Chip(label, selected: _hours == hours, onTap: () => setState(() => _hours = hours)),
          ),
      ]),
      const SizedBox(height: 14),
      AsyncBody<SecuritySummary>(
        value: value,
        onRetry: () => ref.invalidate(securitySummaryProvider(_hours)),
        builder: (s) {
          final attempts = s.total('attempts');
          final incidents = s.total('incidents');
          return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            GridView.count(
              crossAxisCount: 2,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              mainAxisSpacing: 10,
              crossAxisSpacing: 10,
              childAspectRatio: 1.25,
              children: [
                _Stat('Attack attempts', '$attempts', Icons.gpp_maybe_outlined, attempts > 0 ? Iw.offline : Iw.online, '${s.total('failedLogins')} on IronWatch · ${s.total('bmcFailures')} on BMCs', alarm: attempts > 0),
                _Stat('Source IPs', '${s.total('uniqueSources')}', Icons.public, Iw.sevInfo, 'addresses behind the attempts'),
                _Stat('Incidents', '$incidents', Icons.radar, incidents > 0 ? const Color(0xFFF97316) : Iw.unknown, 'brute force, spraying, scanning'),
                _Stat('Blocked IPs', '${s.total('blockedIps')}', Icons.block, const Color(0xFFA855F7), 'refused by IronWatch right now', onTap: () => setState(() => _tab = 2)),
              ],
            ),
            const SectionTitle('Attempts over time'),
            IwCard(
              padding: const EdgeInsets.fromLTRB(14, 12, 14, 10),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                SizedBox(height: 96, child: _Timeline(s.timeline, primary: c.primary)),
                const SizedBox(height: 8),
                Row(children: [
                  _Legend(c.primary, 'IronWatch'),
                  const SizedBox(width: 14),
                  const _Legend(Iw.degraded, 'BMCs'),
                  const Spacer(),
                  Text(s.hours <= 48 ? 'per hour' : 'per 6 hours', style: TextStyle(fontSize: 11, color: c.mutedForeground)),
                ]),
              ]),
            ),
            const SectionTitle('Where the attacks come from'),
            if (s.topSources.isEmpty)
              IwCard(child: Text('No attack attempts in this period.', style: TextStyle(color: c.mutedForeground)))
            else
              IwCard(
                padding: EdgeInsets.zero,
                child: Column(children: [
                  for (final (i, src) in s.topSources.indexed) ...[
                    if (i > 0) Divider(height: 1, color: c.border),
                    _SourceRow(src, onTap: () => _openIp(src.ip)),
                  ],
                ]),
              ),
            const SectionTitle('Incidents'),
            if (s.incidents.isEmpty)
              IwCard(child: Text('No incidents in this period.', style: TextStyle(color: c.mutedForeground)))
            else
              for (final e in s.incidents) Padding(padding: const EdgeInsets.only(bottom: 10), child: _EventCard(e, onIp: _openIp)),
            const SectionTitle('Most targeted accounts'),
            if (s.topTargets.isEmpty)
              IwCard(child: Text('No failed logins against an account in this period.', style: TextStyle(color: c.mutedForeground)))
            else
              IwCard(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                child: Column(children: [
                  for (final t in s.topTargets)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 7),
                      child: Row(children: [
                        Expanded(child: Text((t['target'] ?? '').toString(), style: const TextStyle(fontFamily: 'monospace', fontSize: 13), overflow: TextOverflow.ellipsis)),
                        Text('${t['attempts'] ?? 0} attempts', style: TextStyle(fontSize: 12, color: c.mutedForeground)),
                      ]),
                    ),
                ]),
              ),
          ]);
        },
      ),
    ]);
  }

  // ── Events ────────────────────────────────────────────────────────────────

  Widget _events(IwColorsOf c) {
    final q = _eventsQuery;
    final value = ref.watch(securityEventsProvider(q));
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        for (final (src, label) in [(null, 'All'), ('IRONWATCH', 'IronWatch'), ('BMC', 'BMCs')])
          Padding(
            padding: const EdgeInsets.only(right: 8),
            child: _Chip(label, selected: _source == src, onTap: () => setState(() {
              _source = src;
              _page = 1;
            })),
          ),
      ]),
      const SizedBox(height: 10),
      Container(
        padding: const EdgeInsets.symmetric(horizontal: 12),
        decoration: BoxDecoration(color: c.card.withValues(alpha: 0.6), borderRadius: BorderRadius.circular(10), border: Border.all(color: c.border)),
        child: DropdownButtonHideUnderline(
          child: DropdownButton<String?>(
            key: const Key('security-type'),
            value: _type,
            isExpanded: true,
            items: [
              const DropdownMenuItem<String?>(value: null, child: Text('All event types')),
              for (final e in securityTypeLabel.entries) DropdownMenuItem<String?>(value: e.key, child: Text(e.value)),
            ],
            onChanged: (v) => setState(() {
              _type = v;
              _page = 1;
            }),
          ),
        ),
      ),
      const SizedBox(height: 14),
      AsyncBody<Paged<SecurityEvent>>(
        value: value,
        onRetry: () => ref.invalidate(securityEventsProvider(q)),
        emptyWhen: (p) => p.items.isEmpty,
        emptyText: 'No events yet.',
        builder: (p) => Column(children: [
          for (final e in p.items) Padding(padding: const EdgeInsets.only(bottom: 10), child: _EventCard(e, onIp: _openIp)),
          Row(children: [
            Text('Page ${p.page} of ${p.totalPages} · ${p.total} events', style: TextStyle(fontSize: 12, color: c.mutedForeground)),
            const Spacer(),
            IwButton('Previous', onTap: p.page > 1 ? () => setState(() => _page = p.page - 1) : null),
            const SizedBox(width: 8),
            IwButton('Next', onTap: p.hasMore ? () => setState(() => _page = p.page + 1) : null),
          ]),
        ]),
      ),
    ]);
  }

  // ── Blocked IPs ───────────────────────────────────────────────────────────

  Widget _blocked(IwColorsOf c) {
    final value = ref.watch(blockedIpsProvider);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text('Blocked addresses cannot open IronWatch or its API. BMC attackers must be blocked on the firewall in front of the BMC.', style: TextStyle(fontSize: 13, color: c.mutedForeground)),
      const SizedBox(height: 12),
      if (_canAct) _BlockForm(onBlock: _block),
      const SizedBox(height: 12),
      AsyncBody<List<BlockedIp>>(
        value: value,
        onRetry: () => ref.invalidate(blockedIpsProvider),
        emptyWhen: (l) => l.isEmpty,
        emptyText: 'No addresses are blocked.',
        builder: (list) => Column(children: [
          for (final b in list)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: IwCard(
                padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    InkWell(onTap: () => _openIp(b.ip), child: Text(b.ip, style: TextStyle(fontFamily: 'monospace', fontSize: 15, fontWeight: FontWeight.w700, color: c.primary))),
                    const SizedBox(width: 8),
                    _Badge(b.automatic ? 'automatic' : 'by hand', color: b.automatic ? const Color(0xFFF97316) : null),
                    const Spacer(),
                    Text('${b.hits} refused', style: TextStyle(fontSize: 12, color: c.mutedForeground)),
                  ]),
                  const SizedBox(height: 6),
                  Text(b.reason, style: const TextStyle(fontSize: 13)),
                  const SizedBox(height: 4),
                  Text(b.expiresAt == null ? 'until unblocked' : 'until ${dateTime(b.expiresAt)}', style: TextStyle(fontSize: 12, color: c.mutedForeground)),
                  if (_canAct) ...[
                    const SizedBox(height: 10),
                    IwButton('Unblock', icon: Icons.lock_open_outlined, onTap: () => _unblock(b.ip)),
                  ],
                ]),
              ),
            ),
        ]),
      ),
    ]);
  }

  // ── Trusted ───────────────────────────────────────────────────────────────

  Widget _trusted(IwColorsOf c) {
    final list = ref.watch(trustedIpsProvider);
    final me = ref.watch(myIpProvider).valueOrNull;
    final myIp = me?['ip']?.toString();
    final myTrusted = me?['trusted'] == true;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text('Trusted addresses (office, VPN) are never blocked automatically, however many failed logins come from them.', style: TextStyle(fontSize: 13, color: c.mutedForeground)),
      const SizedBox(height: 12),
      if (myIp != null)
        IwCard(
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
          child: Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Eyebrow('This phone reaches IronWatch from', size: 10),
                const SizedBox(height: 4),
                Text(myIp, style: const TextStyle(fontFamily: 'monospace', fontSize: 15, fontWeight: FontWeight.w700)),
                Text(myTrusted ? 'Trusted' : 'Not trusted', style: TextStyle(fontSize: 12, color: myTrusted ? Iw.online : c.mutedForeground)),
              ]),
            ),
            if (_canAct && !myTrusted) IwButton('Trust it', icon: Icons.verified_user_outlined, onTap: () => _trust(myIp, 'This phone')),
          ]),
        ),
      if (myIp != null) const SizedBox(height: 12),
      if (_canAct) _TrustForm(onTrust: _trust),
      const SizedBox(height: 12),
      AsyncBody<List<TrustedIp>>(
        value: list,
        onRetry: () => ref.invalidate(trustedIpsProvider),
        emptyWhen: (l) => l.isEmpty,
        emptyText: 'No trusted addresses yet.',
        builder: (items) => Column(children: [
          for (final t in items)
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: IwCard(
                padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                child: Row(children: [
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(t.cidr, style: const TextStyle(fontFamily: 'monospace', fontSize: 15, fontWeight: FontWeight.w700)),
                      if (t.note?.isNotEmpty == true) Text(t.note!, style: const TextStyle(fontSize: 13)),
                      Text('since ${dateTime(t.createdAt)}', style: TextStyle(fontSize: 12, color: c.mutedForeground)),
                    ]),
                  ),
                  if (_canAct) IwButton('Remove', icon: Icons.close, onTap: () => _untrust(t)),
                ]),
              ),
            ),
        ]),
      ),
    ]);
  }
}

// ── Pieces ───────────────────────────────────────────────────────────────────

class _Chip extends StatelessWidget {
  const _Chip(this.label, {required this.selected, required this.onTap});
  final String label;
  final bool selected;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    return InkWell(
      borderRadius: BorderRadius.circular(999),
      onTap: onTap,
      child: Container(
        height: 32,
        padding: const EdgeInsets.symmetric(horizontal: 14),
        alignment: Alignment.center,
        decoration: BoxDecoration(borderRadius: BorderRadius.circular(999), color: selected ? c.primary : c.card.withValues(alpha: 0.6), border: Border.all(color: selected ? c.primary : c.border)),
        child: Text(label, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: selected ? c.primaryForeground : c.foreground)),
      ),
    );
  }
}

class _Badge extends StatelessWidget {
  const _Badge(this.text, {this.color});
  final String text;
  final Color? color;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    final col = color ?? c.mutedForeground;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(color: col.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(4)),
      child: Text(text, style: TextStyle(fontSize: 10, fontWeight: FontWeight.w600, color: col)),
    );
  }
}

class _Legend extends StatelessWidget {
  const _Legend(this.color, this.text);
  final Color color;
  final String text;
  @override
  Widget build(BuildContext context) => Row(mainAxisSize: MainAxisSize.min, children: [
        Container(width: 10, height: 10, decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(2))),
        const SizedBox(width: 6),
        Text(text, style: TextStyle(fontSize: 11, color: iw(context).mutedForeground)),
      ]);
}

/// The dashboard's KPI tile, in the colours of the web's Security stats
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
          Expanded(child: Eyebrow(label, color: alarm ? Iw.neonRed : c.primary, size: 10)),
          Container(width: 30, height: 30, decoration: BoxDecoration(color: color.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(9)), child: Icon(icon, size: 16, color: color)),
        ]),
        const Spacer(),
        Text(value, style: TextStyle(fontSize: 32, fontWeight: FontWeight.w700, height: 1, color: color, shadows: [Shadow(color: color.withValues(alpha: 0.55), blurRadius: 18)])),
        const SizedBox(height: 6),
        Text(sub, style: TextStyle(fontSize: 11, color: c.mutedForeground), maxLines: 2, overflow: TextOverflow.ellipsis),
      ]),
    );
  }
}

/// Stacked bars per bucket: IronWatch attempts in the primary colour, BMC attempts in amber
class _Timeline extends StatelessWidget {
  const _Timeline(this.buckets, {required this.primary});
  final List<Map<String, dynamic>> buckets;
  final Color primary;
  @override
  Widget build(BuildContext context) => CustomPaint(size: Size.infinite, painter: _TimelinePainter(buckets, primary, Iw.degraded, iw(context).border));
}

class _TimelinePainter extends CustomPainter {
  _TimelinePainter(this.buckets, this.a, this.b, this.baseline);
  final List<Map<String, dynamic>> buckets;
  final Color a;
  final Color b;
  final Color baseline;
  int _n(dynamic v) => v is num ? v.toInt() : 0;
  @override
  void paint(Canvas canvas, Size size) {
    canvas.drawLine(Offset(0, size.height - 0.5), Offset(size.width, size.height - 0.5), Paint()..color = baseline);
    if (buckets.isEmpty) return;
    final max = buckets.fold<int>(1, (m, x) => (_n(x['ironwatch']) + _n(x['bmc'])) > m ? _n(x['ironwatch']) + _n(x['bmc']) : m);
    final slot = size.width / buckets.length;
    final w = (slot * 0.7).clamp(1.0, 14.0);
    for (final (i, x) in buckets.indexed) {
      final left = i * slot + (slot - w) / 2;
      final hA = size.height * _n(x['ironwatch']) / max;
      final hB = size.height * _n(x['bmc']) / max;
      if (hA > 0) canvas.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(left, size.height - hA, w, hA), const Radius.circular(2)), Paint()..color = a);
      if (hB > 0) canvas.drawRRect(RRect.fromRectAndRadius(Rect.fromLTWH(left, size.height - hA - hB, w, hB), const Radius.circular(2)), Paint()..color = b);
    }
  }

  @override
  bool shouldRepaint(_TimelinePainter old) => old.buckets != buckets || old.a != a;
}

class _SourceRow extends StatelessWidget {
  const _SourceRow(this.s, {required this.onTap});
  final SecuritySource s;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    final where = [s.owner, s.country].whereType<String>().where((x) => x.isNotEmpty).join(' · ');
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
        child: Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Text(s.ip, style: TextStyle(fontFamily: 'monospace', fontSize: 14, fontWeight: FontWeight.w700, color: c.primary)),
                const SizedBox(width: 8),
                if (s.blocked) const _Badge('blocked', color: Color(0xFFA855F7)),
                if (s.isPrivate) const _Badge('private network'),
              ]),
              const SizedBox(height: 2),
              Text(where.isEmpty ? (s.isPrivate ? 'Inside your network' : 'Owner not looked up yet') : where, style: TextStyle(fontSize: 12, color: c.mutedForeground), maxLines: 1, overflow: TextOverflow.ellipsis),
              Text(s.types.map((t) => '${typeLabel((t['type'] ?? '').toString())} ×${t['count'] ?? 0}').join(', '), style: TextStyle(fontSize: 11, color: c.mutedForeground), maxLines: 2, overflow: TextOverflow.ellipsis),
            ]),
          ),
          const SizedBox(width: 10),
          Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
            Text('${s.attempts}', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
            Text(timeAgo(s.lastSeen), style: TextStyle(fontSize: 11, color: c.mutedForeground)),
          ]),
        ]),
      ),
    );
  }
}

class _EventCard extends StatelessWidget {
  const _EventCard(this.e, {required this.onIp});
  final SecurityEvent e;
  final void Function(String ip) onIp;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    return IwCard(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          SeverityPill(e.severity),
          const SizedBox(width: 8),
          _Badge(e.source == 'BMC' ? 'BMC' : 'IronWatch'),
          const Spacer(),
          Text(timeAgo(e.occurredAt), style: TextStyle(fontSize: 12, color: c.mutedForeground)),
        ]),
        const SizedBox(height: 8),
        Text(typeLabel(e.type), style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
        const SizedBox(height: 4),
        Text(e.message, style: const TextStyle(fontSize: 13)),
        const SizedBox(height: 6),
        Wrap(spacing: 12, runSpacing: 4, children: [
          if (e.sourceIp != null)
            InkWell(onTap: () => onIp(e.sourceIp!), child: Text(e.sourceIp!, style: TextStyle(fontFamily: 'monospace', fontSize: 12, color: c.primary))),
          if (e.target != null) Text('→ ${e.target}', style: TextStyle(fontSize: 12, color: c.mutedForeground, fontFamily: 'monospace')),
          if (e.assetId != null)
            InkWell(onTap: () => context.go('/servers/${e.assetId}'), child: Text(e.assetHostname ?? 'server', style: TextStyle(fontSize: 12, color: c.primary))),
        ]),
      ]),
    );
  }
}

class _BlockForm extends StatefulWidget {
  const _BlockForm({required this.onBlock});
  final Future<void> Function(String ip, String reason, int? minutes) onBlock;
  @override
  State<_BlockForm> createState() => _BlockFormState();
}

const _durations = [(60, '1 hour'), (1440, '1 day'), (10080, '7 days'), (null, 'Until unblocked')];

class _BlockFormState extends State<_BlockForm> {
  final _ip = TextEditingController();
  final _reason = TextEditingController();
  int? _minutes = 1440;
  bool _busy = false;

  @override
  void dispose() {
    _ip.dispose();
    _reason.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!looksLikeIp(_ip.text)) return;
    setState(() => _busy = true);
    await widget.onBlock(_ip.text.trim(), _reason.text.trim().isEmpty ? 'Blocked by hand' : _reason.text.trim(), _minutes);
    if (mounted) {
      _ip.clear();
      _reason.clear();
      setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    return IwCard(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Eyebrow('Block an address', size: 10),
        const SizedBox(height: 10),
        TextField(key: const Key('block-ip'), controller: _ip, keyboardType: TextInputType.url, style: const TextStyle(fontFamily: 'monospace'), decoration: const InputDecoration(labelText: 'IP address', hintText: '203.0.113.7', isDense: true), onChanged: (_) => setState(() {})),
        const SizedBox(height: 8),
        TextField(key: const Key('block-reason'), controller: _reason, decoration: const InputDecoration(labelText: 'Reason', hintText: 'Seen scanning our BMCs', isDense: true)),
        const SizedBox(height: 10),
        Row(children: [
          Expanded(
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              decoration: BoxDecoration(borderRadius: BorderRadius.circular(10), border: Border.all(color: c.border)),
              child: DropdownButtonHideUnderline(
                child: DropdownButton<int?>(
                  value: _minutes,
                  isExpanded: true,
                  items: [for (final (m, label) in _durations) DropdownMenuItem<int?>(value: m, child: Text(label))],
                  onChanged: (v) => setState(() => _minutes = v),
                ),
              ),
            ),
          ),
          const SizedBox(width: 10),
          IwButton('Block', icon: Icons.block, color: Iw.offline, busy: _busy, onTap: looksLikeIp(_ip.text) ? _submit : null),
        ]),
      ]),
    );
  }
}

class _TrustForm extends StatefulWidget {
  const _TrustForm({required this.onTrust});
  final Future<void> Function(String cidr, String? note) onTrust;
  @override
  State<_TrustForm> createState() => _TrustFormState();
}

class _TrustFormState extends State<_TrustForm> {
  final _cidr = TextEditingController();
  final _note = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _cidr.dispose();
    _note.dispose();
    super.dispose();
  }

  bool get _valid => looksLikeIp(_cidr.text.split('/').first) && (!_cidr.text.contains('/') || (int.tryParse(_cidr.text.split('/').last) ?? 0) >= 8);

  Future<void> _submit() async {
    setState(() => _busy = true);
    await widget.onTrust(_cidr.text.trim(), _note.text.trim());
    if (mounted) {
      _cidr.clear();
      _note.clear();
      setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return IwCard(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Eyebrow('Trust an address or range', size: 10),
        const SizedBox(height: 10),
        TextField(key: const Key('trust-cidr'), controller: _cidr, keyboardType: TextInputType.url, style: const TextStyle(fontFamily: 'monospace'), decoration: const InputDecoration(labelText: 'IP or IPv4 range', hintText: '203.0.113.0/24', isDense: true), onChanged: (_) => setState(() {})),
        const SizedBox(height: 8),
        Row(children: [
          Expanded(child: TextField(key: const Key('trust-note'), controller: _note, decoration: const InputDecoration(labelText: 'Note', hintText: 'Office', isDense: true))),
          const SizedBox(width: 10),
          IwButton('Trust', icon: Icons.verified_user_outlined, busy: _busy, onTap: _valid ? _submit : null),
        ]),
      ]),
    );
  }
}

/// Everything known about one address, as the web's IP panel: owner, country, reverse DNS, activity by type,
/// block / unblock, and its recent events.
class _IpSheet extends ConsumerWidget {
  const _IpSheet({required this.ip, required this.canAct, required this.scroll, required this.onBlock, required this.onUnblock});
  final String ip;
  final bool canAct;
  final ScrollController scroll;
  final Future<void> Function(String reason, int? minutes) onBlock;
  final Future<void> Function() onUnblock;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = iw(context);
    final value = ref.watch(ipDetailProvider(ip));
    return ListView(controller: scroll, padding: const EdgeInsets.fromLTRB(16, 0, 16, 24), children: [
      Row(children: [
        Expanded(child: Text(ip, style: const TextStyle(fontFamily: 'monospace', fontSize: 20, fontWeight: FontWeight.w700))),
        IconButton(onPressed: () => ref.invalidate(ipDetailProvider(ip)), icon: const Icon(Icons.refresh, size: 20), tooltip: 'Refresh'),
      ]),
      const SizedBox(height: 8),
      AsyncBody<IpDetail>(
        value: value,
        onRetry: () => ref.invalidate(ipDetailProvider(ip)),
        builder: (d) {
          final intel = d.intel;
          String? s(String k) => intel[k]?.toString();
          final blocked = d.blocked;
          return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Wrap(spacing: 6, children: [
              if (d.isPrivate) const _Badge('private network'),
              if (blocked != null) _Badge(blocked.expiresAt == null ? 'blocked until unblocked' : 'blocked until ${dateTime(blocked.expiresAt)}', color: const Color(0xFFA855F7)),
            ]),
            const SizedBox(height: 12),
            IwCard(
              padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [Expanded(child: KV('Owner', s('org'))), Expanded(child: KV('Country', s('country')))]),
                const SizedBox(height: 12),
                Row(children: [Expanded(child: KV('Network', s('networkName') ?? s('cidr'))), Expanded(child: KV('First seen', d.firstSeen == null ? null : timeAgo(d.firstSeen)))]),
                const SizedBox(height: 12),
                KV('Reverse DNS', s('reverseDns'), mono: true),
              ]),
            ),
            if (d.byType.isNotEmpty) ...[
              const SectionTitle('Activity'),
              Wrap(spacing: 6, runSpacing: 6, children: [for (final t in d.byType) _Badge('${typeLabel((t['type'] ?? '').toString())} ×${t['count'] ?? 0}')]),
            ],
            if (canAct && !d.isPrivate) ...[
              const SizedBox(height: 14),
              if (blocked == null)
                IwButton('Block for 1 day', icon: Icons.block, color: Iw.offline, expand: true, onTap: () async {
                  await onBlock('Blocked from the IronWatch app', 1440);
                  if (context.mounted) Navigator.of(context).pop();
                })
              else
                IwButton('Unblock', icon: Icons.lock_open_outlined, expand: true, onTap: () async {
                  await onUnblock();
                  if (context.mounted) Navigator.of(context).pop();
                }),
            ],
            const SectionTitle('Recent events'),
            if (d.events.isEmpty)
              Text('Nothing recorded from this address.', style: TextStyle(color: c.mutedForeground))
            else
              for (final e in d.events.take(20))
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    SizedBox(width: 64, child: Text(timeAgo(e.occurredAt), style: TextStyle(fontSize: 11, color: c.mutedForeground))),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(typeLabel(e.type), style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                        Text(e.message, style: TextStyle(fontSize: 12, color: c.mutedForeground)),
                      ]),
                    ),
                  ]),
                ),
          ]);
        },
      ),
    ]);
  }
}
