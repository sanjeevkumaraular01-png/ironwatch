import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../console/console_screen.dart';
import '../core/auth.dart';
import '../features/alerts/alerts_screen.dart';
import '../features/auth/login_screen.dart';
import '../features/dashboard/dashboard_screen.dart';
import '../features/inbox/inbox_screen.dart';
import '../features/portal/portal_screens.dart';
import '../features/screens.dart';
import '../features/servers/server_screen.dart';
import '../features/servers/servers_screen.dart';
import '../features/shell/main_shell.dart';
import '../features/shell/portal_shell.dart';

/// Pages of the app. Staff land on the dashboard tabs, customers on the portal tabs, nobody signed in on the login.
final routerProvider = Provider<GoRouter>((ref) {
  final auth = ValueNotifier<AuthState>(ref.read(authProvider));
  ref.listen(authProvider, (_, next) => auth.value = next);
  ref.onDispose(auth.dispose);

  return GoRouter(
    initialLocation: '/dashboard',
    refreshListenable: auth,
    redirect: (context, state) {
      final a = auth.value;
      final here = state.matchedLocation;
      if (a.status == AuthStatus.unknown) return here == '/splash' ? null : '/splash';
      if (a.status == AuthStatus.signedOut) return here == '/login' ? null : '/login';
      final portal = here.startsWith('/portal');
      if (a.isCustomer && !portal) return '/portal/servers';
      if (!a.isCustomer && (portal || here == '/login' || here == '/splash')) return '/dashboard';
      return null;
    },
    routes: [
      GoRoute(path: '/splash', builder: (_, __) => const SplashScreen()),
      GoRoute(path: '/login', builder: (_, __) => const LoginScreen()),
      GoRoute(path: '/console/:id', builder: (_, s) => ConsoleScreen(assetId: s.pathParameters['id']!)),
      GoRoute(path: '/share-console/:token', builder: (_, s) => ConsoleScreen(shareToken: s.pathParameters['token']!)),
      StatefulShellRoute.indexedStack(
        builder: (context, state, shell) => MainShell(shell: shell),
        branches: [
          StatefulShellBranch(routes: [GoRoute(path: '/dashboard', builder: (_, __) => const DashboardScreen())]),
          StatefulShellBranch(routes: [
            GoRoute(
              path: '/servers',
              builder: (_, s) => ServersScreen(key: ValueKey(s.uri.queryParameters['status']), initialStatus: s.uri.queryParameters['status']),
              routes: [GoRoute(path: ':id', builder: (_, s) => ServerScreen(id: s.pathParameters['id']!))],
            ),
          ]),
          StatefulShellBranch(routes: [GoRoute(path: '/alerts', builder: (_, __) => const AlertsScreen())]),
          StatefulShellBranch(routes: [GoRoute(path: '/inbox', builder: (_, __) => const InboxScreen())]),
          StatefulShellBranch(routes: [GoRoute(path: '/more', builder: (_, __) => const MoreScreen())]),
        ],
      ),
      StatefulShellRoute.indexedStack(
        builder: (context, state, shell) => PortalShell(shell: shell),
        branches: [
          StatefulShellBranch(routes: [
            GoRoute(
              path: '/portal/servers',
              builder: (_, __) => const PortalServersScreen(),
              routes: [GoRoute(path: ':id', builder: (_, s) => PortalServerScreen(id: s.pathParameters['id']!))],
            ),
          ]),
          StatefulShellBranch(routes: [GoRoute(path: '/portal/uptime', builder: (_, __) => const PortalUptimeScreen())]),
          StatefulShellBranch(routes: [GoRoute(path: '/portal/account', builder: (_, __) => const PortalAccountScreen())]),
        ],
      ),
    ],
  );
});

class SplashScreen extends StatelessWidget {
  const SplashScreen({super.key});
  @override
  Widget build(BuildContext context) => const Scaffold(body: Center(child: CircularProgressIndicator()));
}
