import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/chrome.dart';
import '../../app/theme.dart';
import '../../core/format.dart';
import '../../core/models.dart';
import '../../core/repo.dart';
import '../widgets.dart';

/// The web's Assets page on a phone: title + count, Import / Add device, category tabs, search + status, type +
/// datacenter, then one card per device and "Showing 1–20 of N · Per page".
class ServersScreen extends ConsumerStatefulWidget {
  const ServersScreen({super.key, this.initialStatus});
  final String? initialStatus;
  @override
  ConsumerState<ServersScreen> createState() => _ServersScreenState();
}

const _categories = [('All devices', null), ('Servers', 'servers'), ('Blade chassis', 'blades'), ('Network', 'network'), ('Power', 'power'), ('Storage', 'storage')];

class _ServersScreenState extends ConsumerState<ServersScreen> {
  final _search = TextEditingController();
  Timer? _debounce;
  late AssetQuery _query = AssetQuery(status: widget.initialStatus);
  int _category = 0;

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  void _set(AssetQuery q) => setState(() => _query = q.copyWith(page: 1));

  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    final q = _query.copyWith(category: _categories[_category].$2, clearCategory: _categories[_category].$2 == null);
    final page = ref.watch(assetsProvider(q));
    final total = page.valueOrNull?.total;
    return AppChrome(
      child: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(assetsProvider(q));
          await ref.read(assetsProvider(q).future);
        },
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 18, 16, 24), children: [
          PageTitle(
            'Assets',
            subtitle: total == null ? ' ' : '$total total asset${total == 1 ? '' : 's'}',
            trailing: Row(children: [
              IwButton('Import', icon: Icons.description_outlined, onTap: () => toast(context, 'Import is on the web app')),
              const SizedBox(width: 8),
              IwButton('Add device', icon: Icons.add, filled: true, onTap: () => toast(context, 'Add device is on the web app')),
            ]),
          ),
          const SizedBox(height: 16),
          PillTabs(tabs: _categories.map((e) => e.$1).toList(), selected: _category, onSelect: (i) => setState(() => _category = i)),
          const SizedBox(height: 12),
          Row(children: [
            Expanded(
              flex: 3,
              child: TextField(
                controller: _search,
                decoration: const InputDecoration(hintText: 'Search by hostname, IP, model…', prefixIcon: Icon(Icons.search, size: 18), isDense: true),
                onChanged: (v) {
                  _debounce?.cancel();
                  _debounce = Timer(const Duration(milliseconds: 350), () => _set(_query.copyWith(search: v.trim())));
                },
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              flex: 2,
              child: _Select(
                label: _query.status == null ? 'All Statuses' : statusLabel(_query.status),
                onTap: () => _pick(context, 'Status', [('All Statuses', null), ('Online', 'ONLINE'), ('Offline', 'OFFLINE'), ('Degraded', 'DEGRADED'), ('Critical', 'CRITICAL'), ('Maintenance', 'MAINTENANCE'), ('Unknown', 'UNKNOWN')], (v) => _set(v == null ? _query.copyWith(clearStatus: true) : _query.copyWith(status: v))),
              ),
            ),
          ]),
          const SizedBox(height: 8),
          Row(children: [
            Expanded(child: _Select(label: _query.type == null ? 'All Types' : _query.type!, onTap: () => _pick(context, 'Type', [('All Types', null), ('SERVER', 'SERVER'), ('BMC', 'BMC'), ('IDRAC', 'IDRAC'), ('ILO', 'ILO'), ('SWITCH', 'SWITCH'), ('PDU', 'PDU'), ('STORAGE', 'STORAGE')], (v) => _set(v == null ? _query.copyWith(clearType: true) : _query.copyWith(type: v))))),
            const SizedBox(width: 8),
            Expanded(child: TextField(decoration: const InputDecoration(hintText: 'Datacenter…', isDense: true), onSubmitted: (v) => _set(_query.copyWith(datacenter: v.trim())))),
          ]),
          const SizedBox(height: 14),
          AsyncBody<Paged<Asset>>(
            value: page,
            onRetry: () => ref.invalidate(assetsProvider(q)),
            emptyWhen: (p) => p.items.isEmpty,
            emptyText: _query.search.isNotEmpty ? 'No device matches "${_query.search}"' : 'No devices yet',
            builder: (p) => Column(children: [
              IwCard(
                padding: EdgeInsets.zero,
                child: Column(children: [
                  for (var i = 0; i < p.items.length; i++) ...[
                    if (i > 0) Divider(height: 1, color: c.border),
                    _AssetRow(p.items[i]),
                  ],
                ]),
              ),
              const SizedBox(height: 14),
              Row(children: [
                Text('Showing ${(p.page - 1) * 30 + 1}–${(p.page - 1) * 30 + p.items.length} of ${p.total}', style: TextStyle(fontSize: 13, color: c.mutedForeground)),
                const Spacer(),
                if (p.page > 1) IconButton(onPressed: () => setState(() => _query = _query.copyWith(page: p.page - 1)), icon: const Icon(Icons.chevron_left)),
                Text('Page ${p.page} / ${p.totalPages}', style: TextStyle(fontSize: 13, color: c.mutedForeground)),
                if (p.hasMore) IconButton(onPressed: () => setState(() => _query = _query.copyWith(page: p.page + 1)), icon: const Icon(Icons.chevron_right)),
              ]),
            ]),
          ),
        ]),
      ),
    );
  }

  Future<void> _pick(BuildContext context, String title, List<(String, String?)> options, ValueChanged<String?> onPick) async {
    final v = await showModalBottomSheet<(String?,)>(
      context: context,
      builder: (_) => SafeArea(
        child: ListView(shrinkWrap: true, children: [
          Padding(padding: const EdgeInsets.fromLTRB(16, 14, 16, 6), child: Text(title, style: const TextStyle(fontWeight: FontWeight.w700))),
          for (final (label, value) in options) ListTile(title: Text(label), onTap: () => Navigator.pop(context, (value,))),
        ]),
      ),
    );
    if (v != null) onPick(v.$1);
  }
}

class _Select extends StatelessWidget {
  const _Select({required this.label, required this.onTap});
  final String label;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    return InkWell(
      borderRadius: BorderRadius.circular(10),
      onTap: onTap,
      child: Container(
        height: 42,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        decoration: BoxDecoration(borderRadius: BorderRadius.circular(10), border: Border.all(color: c.border), color: c.background),
        child: Row(children: [Expanded(child: Text(label, style: const TextStyle(fontSize: 14), overflow: TextOverflow.ellipsis)), Icon(Icons.expand_more, size: 16, color: c.mutedForeground)]),
      ),
    );
  }
}

IconData assetTypeIcon(String type) => switch (type) {
      'BMC' || 'IDRAC' || 'ILO' || 'OPENBMC' => Icons.developer_board_outlined,
      'SWITCH' => Icons.lan_outlined,
      'PDU' || 'UPS' => Icons.power_outlined,
      'STORAGE' => Icons.storage_outlined,
      'BLADE_CHASSIS' => Icons.view_module_outlined,
      _ => Icons.dns_outlined,
    };

String assetTypeLabel(String type) => switch (type) {
      'SERVER' => 'Server',
      'BLADE_CHASSIS' => 'Blade chassis',
      'VMWARE_HOST' => 'VMware host',
      'PROXMOX_NODE' => 'Proxmox node',
      'UNKNOWN' => 'Unknown',
      _ => type,
    };

class _AssetRow extends StatelessWidget {
  const _AssetRow(this.a);
  final Asset a;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    final addr = a.ipmiAddress ?? a.ipAddress;
    return InkWell(
      onTap: () => context.go('/servers/${a.id}'),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Container(width: 16, height: 16, margin: const EdgeInsets.only(top: 3), decoration: BoxDecoration(border: Border.all(color: c.border), borderRadius: BorderRadius.circular(4), color: c.secondary)),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(child: Text(a.title, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15), maxLines: 1, overflow: TextOverflow.ellipsis)),
                StatusPill(a.status),
              ]),
              const SizedBox(height: 6),
              Row(children: [
                Icon(assetTypeIcon(a.assetType), size: 14, color: c.primary),
                const SizedBox(width: 6),
                Text(assetTypeLabel(a.assetType), style: TextStyle(fontSize: 13, color: c.foreground.withValues(alpha: 0.9))),
                if (addr != null && addr != a.title) ...[const SizedBox(width: 10), Text(addr, style: TextStyle(fontSize: 13, fontFamily: 'monospace', color: c.mutedForeground))],
              ]),
              const SizedBox(height: 3),
              Text([a.subtitle, 'seen ${timeAgo(a.lastSeenAt)}'].where((s) => s.isNotEmpty).join(' · '), style: TextStyle(fontSize: 12, color: c.mutedForeground), maxLines: 1, overflow: TextOverflow.ellipsis),
            ]),
          ),
        ]),
      ),
    );
  }
}
