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

/// The web's Alerts page: title, "Monitor and manage infrastructure alerts", Open / Acknowledged / All Alerts /
/// Rules / Channels, the severity chips, and one card per alert with Acknowledge and Resolve.
class AlertsScreen extends ConsumerStatefulWidget {
  const AlertsScreen({super.key});
  @override
  ConsumerState<AlertsScreen> createState() => _AlertsScreenState();
}

const _tabs = ['Open', 'Acknowledged', 'All Alerts', 'Rules', 'Channels'];
const _severities = ['INFO', 'WARNING', 'ERROR', 'CRITICAL'];

class _AlertsScreenState extends ConsumerState<AlertsScreen> {
  int _tab = 0;
  String? _severity;
  final Set<String> _busy = {};

  Future<void> _act(AlertEvent a, String what) async {
    setState(() => _busy.add(a.id));
    try {
      await ref.read(apiProvider).post('/alerting/events/${a.id}/$what');
      ref.invalidate(alertsProvider);
      ref.invalidate(assetStatsProvider);
      if (mounted) toast(context, what == 'acknowledge' ? 'Acknowledged' : 'Resolved');
    } catch (e) {
      if (mounted) toast(context, ApiClient.describe(e).message, error: true);
    } finally {
      if (mounted) setState(() => _busy.remove(a.id));
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    final status = switch (_tab) { 0 => 'OPEN', 1 => 'ACKNOWLEDGED', _ => null };
    final q = AlertQuery(status: status, severity: _severity);
    final page = _tab <= 2 ? ref.watch(alertsProvider(q)) : null;
    final canAct = ref.watch(authProvider).currentOrg?.role != 'VIEWER';
    return AppChrome(
      child: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(alertsProvider(q));
          await ref.read(alertsProvider(q).future);
        },
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 18, 16, 24), children: [
          const PageTitle('Alerts', subtitle: 'Monitor and manage infrastructure alerts'),
          const SizedBox(height: 16),
          PillTabs(tabs: _tabs, selected: _tab, onSelect: (i) => setState(() => _tab = i)),
          const SizedBox(height: 12),
          SizedBox(
            height: 32,
            child: ListView(scrollDirection: Axis.horizontal, children: [
              for (final s in _severities)
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: InkWell(
                    borderRadius: BorderRadius.circular(999),
                    onTap: () => setState(() => _severity = _severity == s ? null : s),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                      alignment: Alignment.center,
                      decoration: BoxDecoration(borderRadius: BorderRadius.circular(999), border: Border.all(color: _severity == s ? severityColor(s) : c.border), color: _severity == s ? severityColor(s).withValues(alpha: 0.15) : c.card.withValues(alpha: 0.6)),
                      child: Text(s, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, letterSpacing: 0.5, color: _severity == s ? severityColor(s) : c.foreground)),
                    ),
                  ),
                ),
            ]),
          ),
          const SizedBox(height: 14),
          if (page == null)
            IwCard(child: Text(_tab == 3 ? 'Alert rules are edited on the web app (Alerts → Rules).' : 'Notification channels are set up on the web app (Alerts → Channels).', style: TextStyle(color: c.mutedForeground)))
          else
            AsyncBody<Paged<AlertEvent>>(
              value: page,
              onRetry: () => ref.invalidate(alertsProvider(q)),
              emptyWhen: (p) => p.items.isEmpty,
              emptyText: _tab == 0 ? 'No open alerts. All quiet.' : 'No alerts here',
              builder: (p) => Column(children: [
                for (final a in p.items) Padding(padding: const EdgeInsets.only(bottom: 10), child: _AlertCard(a, busy: _busy.contains(a.id), canAct: canAct, onAct: _act)),
              ]),
            ),
        ]),
      ),
    );
  }
}

class _AlertCard extends StatelessWidget {
  const _AlertCard(this.a, {required this.busy, required this.canAct, required this.onAct});
  final AlertEvent a;
  final bool busy;
  final bool canAct;
  final Future<void> Function(AlertEvent, String) onAct;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    return IwCard(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [SeverityPill(a.severity), const Spacer(), Text(timeAgo(a.createdAt), style: TextStyle(fontSize: 12, color: c.mutedForeground))]),
        const SizedBox(height: 10),
        InkWell(
          onTap: a.assetId == null ? null : () => context.go('/servers/${a.assetId}'),
          child: Text.rich(TextSpan(children: [
            TextSpan(text: a.assetName.isEmpty ? '—' : a.assetName, style: const TextStyle(fontWeight: FontWeight.w700)),
            TextSpan(text: ' · ${a.ruleName}', style: TextStyle(color: c.mutedForeground)),
          ]), style: const TextStyle(fontSize: 15)),
        ),
        const SizedBox(height: 6),
        Text(a.message, style: const TextStyle(fontSize: 14)),
        if (a.status == 'RESOLVED')
          Padding(padding: const EdgeInsets.only(top: 8), child: Text('Resolved ${timeAgo(a.resolvedAt)}', style: const TextStyle(color: Iw.online, fontSize: 12)))
        else if (canAct) ...[
          const SizedBox(height: 12),
          Row(children: [
            if (a.status == 'OPEN') Expanded(child: IwButton('Acknowledge', icon: Icons.done_all, expand: true, busy: busy, onTap: () => onAct(a, 'acknowledge'))),
            if (a.status == 'OPEN') const SizedBox(width: 8),
            Expanded(child: IwButton('Resolve', icon: Icons.close, color: Iw.online, expand: true, busy: busy, onTap: () => onAct(a, 'resolve'))),
          ]),
        ],
      ]),
    );
  }
}
