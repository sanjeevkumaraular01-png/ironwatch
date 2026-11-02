import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/theme.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../../core/repo.dart';
import '../widgets.dart';

/// Every server as a card: name, model, BMC address, status, last seen. Search and status filter on top,
/// more pages as you scroll.
class ServersScreen extends ConsumerStatefulWidget {
  const ServersScreen({super.key, this.initialStatus});
  final String? initialStatus;
  @override
  ConsumerState<ServersScreen> createState() => _ServersScreenState();
}

class _ServersScreenState extends ConsumerState<ServersScreen> {
  final _search = TextEditingController();
  final _scroll = ScrollController();
  Timer? _debounce;
  late AssetQuery _query = AssetQuery(status: widget.initialStatus);
  final List<Asset> _loaded = [];
  int _lastPage = 0;
  bool _loadingMore = false;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (_scroll.position.extentAfter < 400) _more();
    });
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _reset(AssetQuery q) {
    setState(() {
      _query = q.copyWith(page: 1);
      _loaded.clear();
      _lastPage = 0;
    });
  }

  Future<void> _more() async {
    final first = ref.read(assetsProvider(_query)).valueOrNull;
    if (first == null || _loadingMore) return;
    final nextPage = (_lastPage == 0 ? first.page : _lastPage) + 1;
    if (nextPage > first.totalPages) return;
    _loadingMore = true;
    try {
      final next = await ref.read(assetsProvider(_query.copyWith(page: nextPage)).future);
      if (!mounted) return;
      setState(() {
        _loaded.addAll(next.items);
        _lastPage = nextPage;
      });
    } finally {
      _loadingMore = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final page = ref.watch(assetsProvider(_query));
    return Scaffold(
      appBar: AppBar(
        title: const Text('Servers'),
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(96),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
            child: Column(children: [
              TextField(
                controller: _search,
                decoration: InputDecoration(
                  hintText: 'Search name, IP, serial, model',
                  prefixIcon: const Icon(Icons.search),
                  isDense: true,
                  suffixIcon: _search.text.isEmpty
                      ? null
                      : IconButton(
                          icon: const Icon(Icons.close),
                          onPressed: () {
                            _search.clear();
                            _reset(_query.copyWith(search: ''));
                          }),
                ),
                onChanged: (v) {
                  _debounce?.cancel();
                  _debounce = Timer(const Duration(milliseconds: 350), () => _reset(_query.copyWith(search: v.trim())));
                },
              ),
              const SizedBox(height: 8),
              SizedBox(
                height: 34,
                child: ListView(scrollDirection: Axis.horizontal, children: [
                  for (final s in [null, 'ONLINE', 'DEGRADED', 'OFFLINE', 'MAINTENANCE'])
                    Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: ChoiceChip(
                        label: Text(s == null ? 'All' : statusLabel(s)),
                        selected: _query.status == s,
                        avatar: s == null ? null : StatusDot(s, size: 8),
                        onSelected: (_) => _reset(s == null ? _query.copyWith(clearStatus: true) : _query.copyWith(status: s)),
                      ),
                    ),
                ]),
              ),
            ]),
          ),
        ),
      ),
      body: RefreshIndicator(
        onRefresh: () async {
          _reset(_query);
          ref.invalidate(assetsProvider(_query.copyWith(page: 1)));
          await ref.read(assetsProvider(_query.copyWith(page: 1)).future);
        },
        child: AsyncBody<Paged<Asset>>(
          value: page,
          onRetry: () => ref.invalidate(assetsProvider(_query)),
          emptyWhen: (p) => p.items.isEmpty,
          emptyText: _query.search.isNotEmpty ? 'No server matches "${_query.search}"' : 'No servers in this organization yet',
          builder: (p) {
            final items = [...p.items, ..._loaded];
            return ListView.separated(
              controller: _scroll,
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
              itemCount: items.length + 1,
              separatorBuilder: (_, __) => const SizedBox(height: 8),
              itemBuilder: (context, i) {
                if (i == items.length) {
                  return Padding(
                    padding: const EdgeInsets.all(12),
                    child: Center(child: Text(items.length < p.total ? 'Loading more…' : '${p.total} server${p.total == 1 ? '' : 's'}', style: const TextStyle(color: IwColors.muted, fontSize: 12))),
                  );
                }
                return ServerCard(items[i]);
              },
            );
          },
        ),
      ),
    );
  }
}

class ServerCard extends StatelessWidget {
  const ServerCard(this.a, {super.key});
  final Asset a;
  @override
  Widget build(BuildContext context) {
    return Card(
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () => context.go('/servers/${a.id}'),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 12, 12, 12),
          child: Row(children: [
            StatusDot(a.status, size: 12),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(a.title, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15), maxLines: 1, overflow: TextOverflow.ellipsis),
                const SizedBox(height: 2),
                Text(
                  // The address is left out when the name already is the address
                  [a.subtitle, if ((a.ipmiAddress ?? a.ipAddress) != a.title) a.ipmiAddress ?? a.ipAddress].where((s) => s != null && s.isNotEmpty).join(' · '),
                  style: const TextStyle(color: IwColors.muted, fontSize: 12),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ]),
            ),
            const SizedBox(width: 8),
            Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
              Text(statusLabel(a.status), style: TextStyle(color: statusColor(a.status), fontSize: 12, fontWeight: FontWeight.w600)),
              Text(timeAgo(a.lastSeenAt), style: const TextStyle(color: IwColors.muted, fontSize: 11)),
            ]),
            const Icon(Icons.chevron_right, color: IwColors.muted),
          ]),
        ),
      ),
    );
  }
}
