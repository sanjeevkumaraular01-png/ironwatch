import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:ironwatch/app/theme.dart';
import 'package:ironwatch/core/api.dart';
import 'package:ironwatch/core/auth.dart';
import 'package:ironwatch/features/alerts/alerts_screen.dart';
import 'package:ironwatch/features/security/security_screen.dart';
import 'package:ironwatch/features/servers/servers_screen.dart';

/// Answers like the real API (shapes from the backend), without a network.
class FakeApi extends ApiClient {
  FakeApi() : super(TokenStore());
  final posted = <String>[];

  @override
  Future<dynamic> get(String path, {Map<String, dynamic>? query}) async {
    if (path == '/assets') {
      final status = query?['status'];
      final items = [
        {'id': 'a1', 'hostname': 'r750-01', 'ipmiAddress': '10.12.14.11', 'status': 'ONLINE', 'assetType': 'IDRAC', 'vendor': 'Dell', 'model': 'R750', 'lastSeenAt': DateTime.now().toIso8601String(), 'tags': []},
        {'id': 'a2', 'hostname': '10.12.14.58', 'ipmiAddress': '10.12.14.58', 'status': 'OFFLINE', 'assetType': 'SERVER', 'vendor': null, 'model': null, 'lastSeenAt': DateTime.now().subtract(const Duration(minutes: 12)).toIso8601String(), 'tags': []},
      ].where((a) => status == null || a['status'] == status).toList();
      return {'items': items, 'total': items.length, 'page': 1, 'limit': 30, 'totalPages': 1};
    }
    if (path == '/alerting/events') {
      return {
        'items': [
          {'id': 'e1', 'assetId': 'a2', 'severity': 'CRITICAL', 'status': 'OPEN', 'message': '10.12.14.58 is offline', 'createdAt': DateTime.now().toIso8601String(), 'ruleName': 'Server Offline', 'assetHostname': '10.12.14.58', 'rule': {'name': 'Server Offline'}, 'asset': {'id': 'a2', 'hostname': '10.12.14.58'}},
        ],
        'total': 1, 'page': 1, 'limit': 30, 'totalPages': 1,
      };
    }
    if (path == '/security/summary') {
      return {
        'hours': query?['hours'] ?? 24,
        'totals': {'attempts': 42, 'failedLogins': 30, 'bmcFailures': 12, 'bmcLogins': 3, 'incidents': 1, 'uniqueSources': 2, 'blockedIps': blocked.length},
        'topSources': [
          {'ip': '203.0.113.7', 'attempts': 40, 'lastSeen': DateTime.now().toIso8601String(), 'types': [{'type': 'LOGIN_FAILED', 'count': 30}, {'type': 'BMC_LOGIN_FAILED', 'count': 10}], 'isPrivate': false, 'intel': {'org': 'Example Hosting', 'country': 'NL', 'networkName': 'EX-NET', 'reverseDns': null, 'cidr': '203.0.113.0/24'}, 'blocked': null},
          {'ip': '10.12.14.5', 'attempts': 2, 'lastSeen': DateTime.now().toIso8601String(), 'types': [{'type': 'BMC_LOGIN_FAILED', 'count': 2}], 'isPrivate': true, 'intel': null, 'blocked': null},
        ],
        'topTargets': [{'target': 'admin', 'attempts': 25}],
        'incidents': [
          {'id': 's1', 'source': 'IRONWATCH', 'type': 'BRUTE_FORCE', 'severity': 'CRITICAL', 'sourceIp': '203.0.113.7', 'target': 'admin', 'message': '30 failed logins from 203.0.113.7 in 10 minutes', 'occurredAt': DateTime.now().toIso8601String(), 'asset': null},
        ],
        'timeline': [for (var i = 0; i < 24; i++) {'at': DateTime.now().subtract(Duration(hours: 24 - i)).toIso8601String(), 'ironwatch': i % 5, 'bmc': i % 3}],
      };
    }
    if (path == '/security/events') {
      final items = [
        {'id': 's1', 'source': 'IRONWATCH', 'type': 'BRUTE_FORCE', 'severity': 'CRITICAL', 'sourceIp': '203.0.113.7', 'target': 'admin', 'message': '30 failed logins from 203.0.113.7 in 10 minutes', 'occurredAt': DateTime.now().toIso8601String()},
        {'id': 's2', 'source': 'BMC', 'type': 'BMC_LOGIN_FAILED', 'severity': 'WARNING', 'sourceIp': '10.12.14.5', 'target': 'root', 'message': 'iDRAC login failed for root', 'occurredAt': DateTime.now().toIso8601String(), 'asset': {'id': 'a1', 'hostname': 'r750-01'}},
      ].where((e) => query?['source'] == null || e['source'] == query?['source']).toList();
      return {'items': items, 'total': items.length, 'page': 1, 'limit': 30, 'totalPages': 1};
    }
    if (path == '/security/blocked') return blocked;
    if (path == '/security/trusted') return [{'id': 't1', 'cidr': '198.51.100.0/24', 'note': 'Office', 'createdAt': DateTime.now().toIso8601String()}];
    if (path == '/security/my-ip') return {'ip': '198.51.100.9', 'trusted': true};
    throw ApiException('unexpected GET $path');
  }

  final blocked = <Map<String, dynamic>>[];

  @override
  Future<dynamic> post(String path, {Object? data}) async {
    posted.add(path);
    if (path == '/security/blocked') {
      final d = data as Map<String, dynamic>;
      final row = {'id': 'b${blocked.length + 1}', 'ip': d['ip'], 'reason': d['reason'], 'origin': 'manual', 'expiresAt': null, 'hits': 0, 'createdAt': DateTime.now().toIso8601String()};
      blocked.add(row);
      return row;
    }
    return {'id': 'e1', 'status': 'ACKNOWLEDGED'};
  }

  @override
  Future<dynamic> delete(String path) async {
    posted.add('DELETE $path');
    blocked.removeWhere((b) => path.endsWith(b['ip'] as String));
    return null;
  }
}

Widget app(FakeApi api, Widget home) => ProviderScope(overrides: [apiProvider.overrideWithValue(api)], child: MaterialApp(theme: iwTheme(Brightness.dark), home: home));

void main() {
  testWidgets('servers list shows name, model, BMC address and status, and filters by status', (tester) async {
    final api = FakeApi();
    await tester.pumpWidget(app(api, const ServersScreen()));
    await tester.pumpAndSettle();
    expect(find.text('r750-01'), findsOneWidget);
    expect(find.text('10.12.14.11'), findsOneWidget);
    expect(find.textContaining('Dell R750'), findsOneWidget);
    expect(find.text('Online'), findsWidgets);
    expect(find.textContaining('of 2'), findsOneWidget);

    // the status select: All Statuses → Offline
    await tester.tap(find.text('All Statuses'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Offline').last);
    await tester.pumpAndSettle();
    expect(find.text('r750-01'), findsNothing);
    expect(find.text('10.12.14.58'), findsOneWidget);
    expect(find.textContaining('of 1'), findsOneWidget);
  });

  testWidgets('security overview shows the totals, the top source and the incident', (tester) async {
    final api = FakeApi();
    await tester.pumpWidget(app(api, const SecurityScreen()));
    await tester.pumpAndSettle();
    expect(find.text('42'), findsOneWidget);
    expect(find.text('30 on IronWatch · 12 on BMCs'), findsOneWidget);
    expect(find.text('203.0.113.7'), findsWidgets);
    expect(find.textContaining('Example Hosting'), findsOneWidget);
    expect(find.text('Brute force'), findsOneWidget);
    expect(find.text('admin'), findsOneWidget);
  });

  testWidgets('an address can be blocked from the Blocked IPs tab and unblocked again', (tester) async {
    final api = FakeApi();
    await tester.pumpWidget(app(api, const SecurityScreen()));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Blocked IPs'));
    await tester.pumpAndSettle();
    expect(find.text('No addresses are blocked.'), findsOneWidget);

    await tester.enterText(find.byKey(const Key('block-ip')), '203.0.113.7');
    await tester.enterText(find.byKey(const Key('block-reason')), 'Port scan on our BMC network');
    await tester.pumpAndSettle();
    await tester.tap(find.text('Block'));
    await tester.pumpAndSettle();
    expect(api.posted, ['/security/blocked']);
    expect(find.text('Port scan on our BMC network'), findsOneWidget);
    expect(find.text('by hand'), findsOneWidget);

    await tester.ensureVisible(find.text('Unblock'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Unblock'));
    await tester.pumpAndSettle();
    expect(api.posted.last, 'DELETE /security/blocked/203.0.113.7');
    expect(find.text('No addresses are blocked.'), findsOneWidget);
  });

  testWidgets('security events filter by source', (tester) async {
    final api = FakeApi();
    await tester.pumpWidget(app(api, const SecurityScreen()));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Events'));
    await tester.pumpAndSettle();
    expect(find.text('BMC failed login'), findsOneWidget);
    expect(find.text('Brute force'), findsOneWidget);
    await tester.tap(find.text('BMCs'));
    await tester.pumpAndSettle();
    expect(find.text('BMC failed login'), findsOneWidget);
    expect(find.text('Brute force'), findsNothing);
  });

  testWidgets('an open alert can be acknowledged', (tester) async {
    final api = FakeApi();
    await tester.pumpWidget(app(api, const AlertsScreen()));
    await tester.pumpAndSettle();
    expect(find.text('10.12.14.58 is offline'), findsOneWidget);
    expect(find.textContaining('Server Offline', findRichText: true), findsOneWidget);
    expect(find.text('Critical'), findsOneWidget);

    await tester.tap(find.text('Acknowledge'));
    await tester.pumpAndSettle();
    expect(api.posted, ['/alerting/events/e1/acknowledge']);
    expect(find.text('Acknowledged'), findsWidgets);
  });
}
