import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api.dart';
import 'auth.dart';
import 'models.dart';

/// Reads from the API as Riverpod providers: screens watch them, pull-to-refresh invalidates them.
/// Everything here is keyed by the current organization, so switching organization reloads.

final dashboardProvider = FutureProvider.autoDispose<DashboardOverview>((ref) async {
  ref.watch(authProvider.select((a) => a.currentOrgId));
  return DashboardOverview(await ref.watch(apiProvider).get('/dashboard/overview') as Map<String, dynamic>);
});

final assetStatsProvider = FutureProvider.autoDispose<Map<String, dynamic>>((ref) async {
  ref.watch(authProvider.select((a) => a.currentOrgId));
  return (await ref.watch(apiProvider).get('/assets/stats')) as Map<String, dynamic>;
});

class AssetQuery {
  const AssetQuery({this.search = '', this.status, this.page = 1, this.category = 'servers', this.type, this.datacenter = ''});
  final String search;
  final String? status;
  final int page;
  /// servers | blades | network | power | storage | null (every device)
  final String? category;
  final String? type;
  final String datacenter;
  AssetQuery copyWith({String? search, String? status, bool clearStatus = false, int? page, String? category, bool clearCategory = false, String? type, bool clearType = false, String? datacenter}) => AssetQuery(
        search: search ?? this.search,
        status: clearStatus ? null : status ?? this.status,
        page: page ?? this.page,
        category: clearCategory ? null : category ?? this.category,
        type: clearType ? null : type ?? this.type,
        datacenter: datacenter ?? this.datacenter,
      );
  @override
  bool operator ==(Object other) => other is AssetQuery && other.search == search && other.status == status && other.page == page && other.category == category && other.type == type && other.datacenter == datacenter;
  @override
  int get hashCode => Object.hash(search, status, page, category, type, datacenter);
}

final assetsProvider = FutureProvider.autoDispose.family<Paged<Asset>, AssetQuery>((ref, q) async {
  ref.watch(authProvider.select((a) => a.currentOrgId));
  final data = await ref.watch(apiProvider).get('/assets', query: {
    'page': q.page,
    'limit': 30,
    if (q.category != null) 'category': q.category,
    'sortBy': 'hostname',
    'sortOrder': 'asc',
    if (q.search.isNotEmpty) 'search': q.search,
    if (q.status != null) 'status': q.status,
    if (q.type != null) 'type': q.type,
    if (q.datacenter.isNotEmpty) 'datacenter': q.datacenter,
  });
  return Paged.from(data, Asset.new);
});

final assetProvider = FutureProvider.autoDispose.family<Asset, String>((ref, id) async {
  return Asset(await ref.watch(apiProvider).get('/assets/$id') as Map<String, dynamic>);
});

final bmcStatusProvider = FutureProvider.autoDispose.family<BmcStatus, String>((ref, id) async {
  return BmcStatus(await ref.watch(apiProvider).get('/ipmi/$id/status') as Map<String, dynamic>);
});

final sensorsProvider = FutureProvider.autoDispose.family<List<Sensor>, String>((ref, id) async {
  final data = await ref.watch(apiProvider).get('/ipmi/$id/sensors');
  return (data as List).whereType<Map<String, dynamic>>().map(Sensor.new).toList();
});

final assetEventsProvider = FutureProvider.autoDispose.family<Paged<EventLog>, String>((ref, id) async {
  return Paged.from(await ref.watch(apiProvider).get('/event-logs/assets/$id', query: {'limit': 30}), EventLog.new);
});

class AlertQuery {
  const AlertQuery({this.status = 'OPEN', this.page = 1, this.severity});
  final String? status; // OPEN | ACKNOWLEDGED | RESOLVED | null (all)
  final int page;
  final String? severity;
  @override
  bool operator ==(Object other) => other is AlertQuery && other.status == status && other.page == page && other.severity == severity;
  @override
  int get hashCode => Object.hash(status, page, severity);
}

final alertsProvider = FutureProvider.autoDispose.family<Paged<AlertEvent>, AlertQuery>((ref, q) async {
  ref.watch(authProvider.select((a) => a.currentOrgId));
  final data = await ref.watch(apiProvider).get('/alerting/events', query: {'page': q.page, 'limit': 30, if (q.status != null) 'status': q.status, if (q.severity != null) 'severity': q.severity});
  return Paged.from(data, AlertEvent.new);
});

/// Locations with their racks and device counts (the web's Locations page)
final locationsProvider = FutureProvider.autoDispose<List<Map<String, dynamic>>>((ref) async {
  ref.watch(authProvider.select((a) => a.currentOrgId));
  final d = await ref.watch(apiProvider).get('/locations');
  final list = d is Map<String, dynamic> ? (d['items'] ?? d['data'] ?? []) : d;
  return (list as List).whereType<Map<String, dynamic>>().toList();
});

class InboxPage {
  InboxPage({required this.items, required this.more, required this.unread});
  final List<InboxItem> items;
  final bool more;
  final int unread;
}

final inboxProvider = FutureProvider.autoDispose<InboxPage>((ref) async {
  ref.watch(authProvider.select((a) => a.currentOrgId));
  final m = (await ref.watch(apiProvider).get('/inbox', query: {'limit': 50})) as Map<String, dynamic>;
  return InboxPage(items: (m['items'] as List).whereType<Map<String, dynamic>>().map(InboxItem.new).toList(), more: m['more'] == true, unread: (m['unread'] as num?)?.toInt() ?? 0);
});

final unreadProvider = FutureProvider.autoDispose<int>((ref) async {
  ref.watch(authProvider.select((a) => a.currentOrgId));
  final m = (await ref.watch(apiProvider).get('/inbox/unread')) as Map<String, dynamic>;
  return (m['unread'] as num?)?.toInt() ?? 0;
});

// ── Customer portal ──────────────────────────────────────────────────────────

final portalServersProvider = FutureProvider.autoDispose<List<PortalServer>>((ref) async {
  final data = await ref.watch(apiProvider).get('/portal/servers');
  return (data as List).whereType<Map<String, dynamic>>().map(PortalServer.new).toList();
});

final portalServerProvider = FutureProvider.autoDispose.family<PortalServer, String>((ref, id) async {
  return PortalServer(await ref.watch(apiProvider).get('/portal/servers/$id') as Map<String, dynamic>);
});

final portalPowerProvider = FutureProvider.autoDispose.family<String, String>((ref, id) async {
  final m = (await ref.watch(apiProvider).get('/portal/servers/$id/power')) as Map<String, dynamic>;
  return (m['powerState'] ?? 'unknown').toString();
});

final portalMeProvider = FutureProvider.autoDispose<Map<String, dynamic>>((ref) async {
  return (await ref.watch(apiProvider).get('/portal/me')) as Map<String, dynamic>;
});

final slaProvider = FutureProvider.autoDispose.family<SlaReport, String>((ref, month) async {
  return SlaReport(await ref.watch(apiProvider).get('/sla', query: {'month': month}) as Map<String, dynamic>);
});

/// Readable text for a failed provider
String errorText(Object e) => ApiClient.describe(e).message;

// ── Security ─────────────────────────────────────────────────────────────────

final securitySummaryProvider = FutureProvider.autoDispose.family<SecuritySummary, int>((ref, hours) async {
  ref.watch(authProvider.select((a) => a.currentOrgId));
  return SecuritySummary(await ref.watch(apiProvider).get('/security/summary', query: {'hours': hours}) as Map<String, dynamic>);
});

class SecurityEventsQuery {
  const SecurityEventsQuery({this.source, this.type, this.ip, this.page = 1});
  final String? source; // IRONWATCH | BMC | null (both)
  final String? type;
  final String? ip;
  final int page;
  @override
  bool operator ==(Object other) => other is SecurityEventsQuery && other.source == source && other.type == type && other.ip == ip && other.page == page;
  @override
  int get hashCode => Object.hash(source, type, ip, page);
}

final securityEventsProvider = FutureProvider.autoDispose.family<Paged<SecurityEvent>, SecurityEventsQuery>((ref, q) async {
  ref.watch(authProvider.select((a) => a.currentOrgId));
  final data = await ref.watch(apiProvider).get('/security/events', query: {'page': q.page, 'limit': 30, if (q.source != null) 'source': q.source, if (q.type != null) 'type': q.type, if (q.ip != null) 'ip': q.ip});
  return Paged.from(data, SecurityEvent.new);
});

final blockedIpsProvider = FutureProvider.autoDispose<List<BlockedIp>>((ref) async {
  final data = await ref.watch(apiProvider).get('/security/blocked');
  return (data as List).whereType<Map<String, dynamic>>().map(BlockedIp.new).toList();
});

final trustedIpsProvider = FutureProvider.autoDispose<List<TrustedIp>>((ref) async {
  final data = await ref.watch(apiProvider).get('/security/trusted');
  return (data as List).whereType<Map<String, dynamic>>().map(TrustedIp.new).toList();
});

/// {ip, trusted}: the address this phone reaches IronWatch from
final myIpProvider = FutureProvider.autoDispose<Map<String, dynamic>>((ref) async {
  return (await ref.watch(apiProvider).get('/security/my-ip')) as Map<String, dynamic>;
});

final ipDetailProvider = FutureProvider.autoDispose.family<IpDetail, String>((ref, ip) async {
  ref.watch(authProvider.select((a) => a.currentOrgId));
  return IpDetail(await ref.watch(apiProvider).get('/security/ip/$ip') as Map<String, dynamic>);
});
