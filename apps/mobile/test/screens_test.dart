import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:ironwatch/app/theme.dart';
import 'package:ironwatch/core/api.dart';
import 'package:ironwatch/core/auth.dart';
import 'package:ironwatch/features/alerts/alerts_screen.dart';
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
    throw ApiException('unexpected GET $path');
  }

  @override
  Future<dynamic> post(String path, {Object? data}) async {
    posted.add(path);
    return {'id': 'e1', 'status': 'ACKNOWLEDGED'};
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
