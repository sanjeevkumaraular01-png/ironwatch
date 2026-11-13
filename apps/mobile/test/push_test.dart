import 'package:flutter_test/flutter_test.dart';
import 'package:ironwatch/core/push.dart';

void main() {
  test('a notification link opens the matching page of the app', () {
    expect(routeForPushUrl('/assets/a1'), '/servers/a1');
    expect(routeForPushUrl('/assets/a1?tab=sensors'), '/servers/a1');
    expect(routeForPushUrl('/alerts'), '/alerts');
    expect(routeForPushUrl('/notifications'), '/notifications');
    expect(routeForPushUrl('/dashboard'), '/dashboard');
    expect(routeForPushUrl(null), '/dashboard');
    expect(routeForPushUrl('/something/else'), '/dashboard');
  });

  test('customers land in their portal', () {
    expect(routeForPushUrl('/assets/a1', customer: true), '/portal/servers/a1');
    expect(routeForPushUrl('/portal', customer: true), '/portal/servers');
    expect(routeForPushUrl('/alerts', customer: true), '/portal/servers');
    expect(routeForPushUrl(null, customer: true), '/portal/servers');
  });
}
