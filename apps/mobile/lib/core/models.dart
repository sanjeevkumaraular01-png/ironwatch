/// The API's shapes, read loosely: a missing field is null, never a crash.
String? _s(dynamic v) => v?.toString();
int? _i(dynamic v) => v is num ? v.toInt() : int.tryParse(v?.toString() ?? '');
double? _d(dynamic v) => v is num ? v.toDouble() : double.tryParse(v?.toString() ?? '');
Map<String, dynamic> _m(dynamic v) => v is Map<String, dynamic> ? v : const {};
List<Map<String, dynamic>> _list(dynamic v) => v is List ? v.whereType<Map<String, dynamic>>().toList() : const [];

class Paged<T> {
  Paged({required this.items, required this.total, required this.page, required this.totalPages});
  final List<T> items;
  final int total;
  final int page;
  final int totalPages;
  bool get hasMore => page < totalPages;

  static Paged<T> from<T>(dynamic data, T Function(Map<String, dynamic>) make) {
    final m = _m(data);
    return Paged(items: _list(m['items']).map(make).toList(), total: _i(m['total']) ?? 0, page: _i(m['page']) ?? 1, totalPages: _i(m['totalPages']) ?? 1);
  }
}

class Asset {
  Asset(this.j);
  final Map<String, dynamic> j;
  String get id => j['id'] as String;
  String? get hostname => _s(j['hostname']);
  String? get ipAddress => _s(j['ipAddress']);
  String? get ipmiAddress => _s(j['ipmiAddress']);
  String get status => _s(j['status']) ?? 'UNKNOWN';
  String get assetType => _s(j['assetType']) ?? 'UNKNOWN';
  String? get vendor => _s(j['vendor']);
  String? get model => _s(j['model']);
  String? get serialNumber => _s(j['serialNumber']);
  String? get datacenter => _s(j['datacenter']);
  String? get location => _s(j['location']);
  String? get rack => _s(j['rack']);
  String? get lastSeenAt => _s(j['lastSeenAt']);
  String? get suspendedAt => _s(j['suspendedAt']);
  String? get customerId => _s(j['customerId']);
  List<String> get tags => (j['tags'] as List?)?.map((e) => e.toString()).toList() ?? const [];
  Map<String, dynamic>? get agent => j['agent'] is Map<String, dynamic> ? j['agent'] as Map<String, dynamic> : null;
  List<Map<String, dynamic>> get credentials => _list(j['credentials']);
  int get openAlerts => _i(_m(j['_count'])['alertEvents']) ?? 0;

  /// Name as the lists show it: hostname, else the BMC address, else the IP
  String get title => hostname?.isNotEmpty == true ? hostname! : (ipmiAddress ?? ipAddress ?? id);
  String get subtitle => [vendor, model].where((v) => v != null && v.isNotEmpty).join(' ');
  String? get powerState => _s(_m(j['ipmiData'])['powerState'] ?? _m(j['redfishData'])['powerState']);
  bool get hasBmcLogin => credentials.any((c) => c['type'] == 'REDFISH' || c['type'] == 'IPMI');
}

class BmcStatus {
  BmcStatus(this.j);
  final Map<String, dynamic> j;
  String get powerState => _s(j['powerState']) ?? 'unknown';
  String? get source => _s(j['source']);
  double? get temperature => _d(j['temperature']);
  double? get powerConsumption => _d(j['powerConsumption']);
  String? get error => _s(j['error']);
  String? get lastUpdated => _s(j['lastUpdated']);
}

class Sensor {
  Sensor(this.j);
  final Map<String, dynamic> j;
  String get name => _s(j['name']) ?? '';
  String get value => _s(j['value']) ?? '';
  String get unit => _s(j['unit']) ?? '';
  String get status => _s(j['status']) ?? '';
  bool get bad => RegExp(r'crit|fail|nr|nc|warn', caseSensitive: false).hasMatch(status);
}

class EventLog {
  EventLog(this.j);
  final Map<String, dynamic> j;
  String get id => j['id'] as String;
  String get severity => _s(j['severity']) ?? 'INFO';
  String get source => _s(j['source']) ?? '';
  String get message => _s(j['message']) ?? '';
  String? get occurredAt => _s(j['occurredAt'] ?? j['createdAt']);
  Map<String, dynamic>? get asset => j['asset'] is Map<String, dynamic> ? j['asset'] as Map<String, dynamic> : null;
}

class AlertEvent {
  AlertEvent(this.j);
  final Map<String, dynamic> j;
  String get id => j['id'] as String;
  String get severity => _s(j['severity']) ?? 'INFO';
  String get status => _s(j['status']) ?? 'OPEN';
  String get message => _s(j['message']) ?? '';
  String? get createdAt => _s(j['createdAt']);
  String? get resolvedAt => _s(j['resolvedAt']);
  String? get assetId => _s(j['assetId']);
  String get assetName => _s(j['assetHostname'])?.isNotEmpty == true ? j['assetHostname'] as String : (_s(_m(j['asset'])['hostname']) ?? _s(_m(j['asset'])['ipAddress']) ?? '');
  String get ruleName => _s(j['ruleName']) ?? _s(_m(j['rule'])['name']) ?? '';
  double? get value => _d(j['value']);
}

class InboxItem {
  InboxItem(this.j);
  final Map<String, dynamic> j;
  String get id => j['id'] as String;
  String get severity => _s(j['severity']) ?? 'INFO';
  String get title => _s(j['title']) ?? '';
  String get message => _s(j['message']) ?? '';
  String? get assetId => _s(j['assetId']);
  String? get assetHostname => _s(j['assetHostname']);
  String? get link => _s(j['link']);
  String? get createdAt => _s(j['createdAt']);
  bool get read => j['read'] == true;
}

class DashboardOverview {
  DashboardOverview(this.j);
  final Map<String, dynamic> j;
  Map<String, dynamic> get fleet => _m(j['fleet']);
  Map<String, dynamic> get agents => _m(j['agents']);
  int fleetInt(String k) => _i(fleet[k]) ?? 0;
  List<Map<String, dynamic>> get locations => _list(j['locations']);
  List<Map<String, dynamic>> get topPower => _list(j['topPower']);
  List<Map<String, dynamic>> get activity => _list(j['activity']);
  Map<String, dynamic>? get security => j['security'] is Map<String, dynamic> ? j['security'] as Map<String, dynamic> : null;
}

class PortalServer {
  PortalServer(this.j);
  final Map<String, dynamic> j;
  String get id => j['id'] as String;
  String? get hostname => _s(j['hostname']);
  String? get ipAddress => _s(j['ipAddress']);
  String get status => _s(j['status']) ?? 'UNKNOWN';
  String? get vendor => _s(j['vendor']);
  String? get model => _s(j['model']);
  String? get serialNumber => _s(j['serialNumber']);
  String? get datacenter => _s(j['datacenter']);
  String? get lastSeenAt => _s(j['lastSeenAt']);
  String? get suspendedAt => _s(j['suspendedAt']);
  String? get suspendReason => _s(j['suspendReason']);
  String? get hardwareReadAt => _s(j['hardwareReadAt']);
  Map<String, dynamic>? get hardware => j['hardware'] is Map<String, dynamic> ? j['hardware'] as Map<String, dynamic> : null;
  String get title => hostname?.isNotEmpty == true ? hostname! : (ipAddress ?? id);
  String get subtitle => [vendor, model].where((v) => v != null && v.isNotEmpty).join(' ');
}

class SlaServer {
  SlaServer(this.j);
  final Map<String, dynamic> j;
  String get id => j['id'] as String;
  String? get hostname => _s(j['hostname']);
  double? get percent => _d(j['percent']);
  int get downMinutes => _i(j['downMinutes']) ?? 0;
  int get maintenanceMinutes => _i(j['maintenanceMinutes']) ?? 0;
  List<Map<String, dynamic>> get outages => _list(j['outages']);
}

class SlaReport {
  SlaReport(this.j);
  final Map<String, dynamic> j;
  String get month => _s(j['month']) ?? '';
  bool get partial => j['partial'] == true;
  double? get average => _d(j['average']);
  List<SlaServer> get servers => _list(j['servers']).map(SlaServer.new).toList();
}
