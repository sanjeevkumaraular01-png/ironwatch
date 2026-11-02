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

/// Alerts as cards with Acknowledge / Resolve; Open, Acknowledged, Resolved and All on top.
class AlertsScreen extends ConsumerStatefulWidget {
  const AlertsScreen({super.key});
  @override
  ConsumerState<AlertsScreen> createState() => _AlertsScreenState();
}

class _AlertsScreenState extends ConsumerState<AlertsScreen> {
  String? _status = 'OPEN';
  final Set<String> _busy = {};

  Future<void> _act(AlertEvent a, String what) async {
    setState(() => _busy.add(a.id));
    try {
      await ref.read(apiProvider).post('/alerting/events/${a.id}/$what');
      ref.invalidate(alertsProvider);
      if (mounted) toast(context, what == 'acknowledge' ? 'Acknowledged' : 'Resolved');
    } catch (e) {
      if (mounted) toast(context, ApiClient.describe(e).message, error: true);
    } finally {
      if (mounted) setState(() => _busy.remove(a.id));
    }
  }

  @override
  Widget build(BuildContext context) {
    final q = AlertQuery(status: _status);
    final page = ref.watch(alertsProvider(q));
    final canAct = ref.watch(authProvider).currentOrg?.role != 'VIEWER';
    return Scaffold(
      appBar: AppBar(
        title: const Text('Alerts'),
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(46),
          child: SizedBox(
            height: 40,
            child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 16), children: [
              for (final s in const [('OPEN', 'Open'), ('ACKNOWLEDGED', 'Acknowledged'), ('RESOLVED', 'Resolved'), (null, 'All')])
                Padding(padding: const EdgeInsets.only(right: 8), child: ChoiceChip(label: Text(s.$2), selected: _status == s.$1, onSelected: (_) => setState(() => _status = s.$1))),
            ]),
          ),
        ),
      ),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(alertsProvider(q).future),
        child: AsyncBody<Paged<AlertEvent>>(
          value: page,
          onRetry: () => ref.invalidate(alertsProvider(q)),
          emptyWhen: (p) => p.items.isEmpty,
          emptyText: _status == 'OPEN' ? 'No open alerts. All quiet.' : 'No alerts here',
          builder: (p) => ListView.separated(
            padding: const EdgeInsets.all(16),
            itemCount: p.items.length,
            separatorBuilder: (_, __) => const SizedBox(height: 8),
            itemBuilder: (_, i) {
              final a = p.items[i];
              final busy = _busy.contains(a.id);
              return Card(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(14, 12, 14, 10),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      SeverityPill(a.severity),
                      const SizedBox(width: 8),
                      Expanded(child: Text(a.ruleName, style: const TextStyle(color: IwColors.muted, fontSize: 12), maxLines: 1, overflow: TextOverflow.ellipsis)),
                      Text(timeAgo(a.createdAt), style: const TextStyle(color: IwColors.muted, fontSize: 11)),
                    ]),
                    const SizedBox(height: 8),
                    InkWell(
                      onTap: a.assetId == null ? null : () => context.go('/servers/${a.assetId}'),
                      child: Text(a.assetName.isEmpty ? '—' : a.assetName, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
                    ),
                    const SizedBox(height: 4),
                    Text(a.message, style: const TextStyle(fontSize: 13)),
                    if (a.status == 'RESOLVED')
                      Padding(padding: const EdgeInsets.only(top: 6), child: Text('Resolved ${timeAgo(a.resolvedAt)}', style: const TextStyle(color: IwColors.online, fontSize: 12)))
                    else if (canAct) ...[
                      const SizedBox(height: 8),
                      Row(children: [
                        if (a.status == 'OPEN')
                          OutlinedButton.icon(
                            onPressed: busy ? null : () => _act(a, 'acknowledge'),
                            icon: const Icon(Icons.done, size: 16),
                            label: const Text('Acknowledge'),
                          ),
                        const SizedBox(width: 8),
                        OutlinedButton.icon(
                          onPressed: busy ? null : () => _act(a, 'resolve'),
                          style: OutlinedButton.styleFrom(foregroundColor: IwColors.online),
                          icon: busy ? const SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.check_circle_outline, size: 16),
                          label: const Text('Resolve'),
                        ),
                      ]),
                    ],
                  ]),
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}
