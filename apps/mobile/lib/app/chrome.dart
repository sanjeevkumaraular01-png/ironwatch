import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/auth.dart';
import '../core/repo.dart';
import 'theme.dart';

/// The page the app is on ('/' when no router is around, as in widget tests)
String currentLocation(BuildContext context) {
  final router = GoRouter.maybeOf(context);
  return router?.routerDelegate.currentConfiguration.uri.path ?? '/';
}

/// The web app's frame on a phone: the sticky header (menu, search, sound, theme, bell, avatar), the page, and the
/// bottom bar with the four places people open most plus "More", which opens the full menu (the sidebar's sections).
class AppChrome extends ConsumerWidget {
  const AppChrome({super.key, required this.child, this.title});
  final Widget child;
  final String? title;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = iw(context);
    final location = currentLocation(context);
    final unread = ref.watch(unreadProvider).valueOrNull ?? 0;
    final alerts = ref.watch(assetStatsProvider).valueOrNull?['activeAlerts'];
    final alertCount = alerts is num ? alerts.toInt() : 0;
    final user = ref.watch(authProvider).user;
    final initials = (user?.name ?? '?').trim().split(RegExp(r'\s+')).map((w) => w.isEmpty ? '' : w[0]).take(2).join().toUpperCase();

    return PageBackground(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        drawer: const _MenuDrawer(),
        appBar: PreferredSize(
          preferredSize: const Size.fromHeight(64),
          child: Builder(
            builder: (context) => Container(
              decoration: BoxDecoration(color: c.background.withValues(alpha: 0.6), border: Border(bottom: BorderSide(color: c.border.withValues(alpha: 0.7)))),
              child: SafeArea(
                bottom: false,
                child: SizedBox(
                  height: 64,
                  child: Row(children: [
                    IconButton(onPressed: () => Scaffold.of(context).openDrawer(), icon: const Icon(Icons.menu, size: 22), tooltip: 'Menu'),
                    const Spacer(),
                    IconButton(onPressed: () => _search(context), icon: const Icon(Icons.search, size: 20), tooltip: 'Search'),
                    IconButton(onPressed: () => _soon(context, 'Alert sounds'), icon: const Icon(Icons.volume_up_outlined, size: 20)),
                    IconButton(onPressed: () => ref.read(themeModeProvider.notifier).toggle(), icon: Icon(Theme.of(context).brightness == Brightness.dark ? Icons.light_mode_outlined : Icons.dark_mode_outlined, size: 20)),
                    Stack(clipBehavior: Clip.none, children: [
                      IconButton(onPressed: () => context.push('/notifications'), icon: const Icon(Icons.notifications_none, size: 21)),
                      if (unread > 0)
                        Positioned(
                          right: 6,
                          top: 6,
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 4),
                            constraints: const BoxConstraints(minWidth: 16),
                            decoration: BoxDecoration(color: const Color(0xFFEF4444), borderRadius: BorderRadius.circular(999)),
                            child: Text(unread > 99 ? '99+' : '$unread', textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontSize: 9, fontWeight: FontWeight.w700, height: 1.5)),
                          ),
                        ),
                    ]),
                    InkWell(
                      borderRadius: BorderRadius.circular(8),
                      onTap: () => context.push('/more'),
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(4, 4, 10, 4),
                        child: Row(children: [
                          Container(
                            width: 32,
                            height: 32,
                            decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: c.primary.withValues(alpha: 0.3), width: 2), gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [c.primary, hsl(252, 85, 62)])),
                            alignment: Alignment.center,
                            child: Text(initials, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: c.primaryForeground)),
                          ),
                          const SizedBox(width: 4),
                          Icon(Icons.expand_more, size: 16, color: c.mutedForeground),
                        ]),
                      ),
                    ),
                  ]),
                ),
              ),
            ),
          ),
        ),
        body: child,
        bottomNavigationBar: _BottomNav(location: location, alerts: alertCount),
      ),
    );
  }

  void _search(BuildContext context) => showSearch(context: context, delegate: _AssetSearch());
  void _soon(BuildContext context, String what) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$what: on the web app for now')));
}

/// The phone bar of the web app: Home, Alerts (with the open-alert count), Servers, Locations, More
class _BottomNav extends StatelessWidget {
  const _BottomNav({required this.location, required this.alerts});
  final String location;
  final int alerts;

  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    final items = [
      ('Home', '/dashboard', Icons.dashboard_outlined),
      ('Alerts', '/alerts', Icons.notifications_none),
      ('Servers', '/servers', Icons.dns_outlined),
      ('Locations', '/locations', Icons.location_on_outlined),
    ];
    bool active(String href) => href == '/dashboard' ? location == '/dashboard' : location.startsWith(href);
    return Container(
      decoration: BoxDecoration(color: c.background.withValues(alpha: 0.85), border: Border(top: BorderSide(color: c.border.withValues(alpha: 0.7)))),
      child: SafeArea(
        top: false,
        child: SizedBox(
          height: 56,
          child: Row(children: [
            for (final (label, href, icon) in items)
              Expanded(
                child: InkWell(
                  onTap: () => context.go(href),
                  child: Stack(alignment: Alignment.center, children: [
                    if (active(href))
                      Positioned(
                        top: 0,
                        left: 20,
                        right: 20,
                        child: Container(height: 2, decoration: BoxDecoration(color: c.primary, borderRadius: BorderRadius.circular(2), boxShadow: [BoxShadow(color: c.primary, blurRadius: 8)])),
                      ),
                    Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                      Stack(clipBehavior: Clip.none, children: [
                        Icon(icon, size: 20, color: active(href) ? c.primary : c.mutedForeground),
                        if (href == '/alerts' && alerts > 0)
                          Positioned(
                            right: -10,
                            top: -6,
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 4),
                              constraints: const BoxConstraints(minWidth: 18),
                              decoration: BoxDecoration(color: const Color(0xFFEF4444), borderRadius: BorderRadius.circular(999)),
                              child: Text(alerts > 99 ? '99+' : '$alerts', textAlign: TextAlign.center, style: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w700, height: 1.8)),
                            ),
                          ),
                      ]),
                      const SizedBox(height: 2),
                      Text(label, style: TextStyle(fontSize: 11, fontWeight: FontWeight.w500, color: active(href) ? c.primary : c.mutedForeground)),
                    ]),
                  ]),
                ),
              ),
            Expanded(
              child: Builder(
                builder: (context) => InkWell(
                  onTap: () => Scaffold.of(context).openDrawer(),
                  child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                    Icon(Icons.menu, size: 20, color: c.mutedForeground),
                    const SizedBox(height: 2),
                    Text('More', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w500, color: c.mutedForeground)),
                  ]),
                ),
              ),
            ),
          ]),
        ),
      ),
    );
  }
}

class MenuItemDef {
  const MenuItemDef(this.label, this.href, this.icon);
  final String label;
  final String href;
  final IconData icon;
}

/// The sidebar of the web app, section by section
const menuSections = <(String?, List<MenuItemDef>)>[
  (null, [MenuItemDef('Dashboard', '/dashboard', Icons.dashboard_outlined)]),
  ('Infrastructure', [
    MenuItemDef('Assets', '/servers', Icons.dns_outlined),
    MenuItemDef('Inventory', '/inventory', Icons.inventory_2_outlined),
    MenuItemDef('Locations', '/locations', Icons.location_on_outlined),
    MenuItemDef('IP Addresses', '/ipam', Icons.lan_outlined),
    MenuItemDef('Network map', '/network', Icons.hub_outlined),
    MenuItemDef('Catalog', '/catalog', Icons.menu_book_outlined),
    MenuItemDef('Customers', '/customers', Icons.business_outlined),
    MenuItemDef('Orders', '/services', Icons.assignment_outlined),
    MenuItemDef('DC Agents', '/agents', Icons.cell_tower),
    MenuItemDef('Discovery', '/discovery', Icons.search),
    MenuItemDef('IPMI', '/ipmi', Icons.memory),
  ]),
  ('Operations', [
    MenuItemDef('Monitoring', '/monitoring', Icons.show_chart),
    MenuItemDef('Sensors', '/sensors', Icons.thermostat),
    MenuItemDef('Alerts', '/alerts', Icons.notifications_none),
    MenuItemDef('Maintenance', '/maintenance', Icons.event_available_outlined),
    MenuItemDef('Firmware', '/firmware', Icons.storage_outlined),
    MenuItemDef('Console', '/console', Icons.monitor_outlined),
    MenuItemDef('Virtual Media', '/virtual-media', Icons.album_outlined),
  ]),
  ('Virtualization', [
    MenuItemDef('VMware', '/vmware', Icons.cloud_outlined),
    MenuItemDef('Proxmox', '/proxmox', Icons.dataset_outlined),
  ]),
  ('Administration', [
    MenuItemDef('Security', '/security', Icons.gpp_maybe_outlined),
    MenuItemDef('Audit', '/audit', Icons.shield_outlined),
    MenuItemDef('Users', '/users', Icons.people_outline),
    MenuItemDef('Integrations', '/integrations', Icons.power_outlined),
    MenuItemDef('Tools', '/tools', Icons.build_outlined),
    MenuItemDef('Settings', '/settings', Icons.settings_outlined),
  ]),
];

class _MenuDrawer extends ConsumerWidget {
  const _MenuDrawer();
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = iw(context);
    final dark = Theme.of(context).brightness == Brightness.dark;
    final location = currentLocation(context);
    final org = ref.watch(authProvider).currentOrg;
    return Drawer(
      backgroundColor: dark ? Iw.sidebar : Colors.white,
      width: 280,
      child: SafeArea(
        child: Column(children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 12, 10),
            child: Row(children: [
              Container(
                width: 36,
                height: 36,
                decoration: BoxDecoration(borderRadius: BorderRadius.circular(10), gradient: LinearGradient(colors: [c.primary, hsl(252, 85, 62)])),
                child: Icon(Icons.shield_outlined, color: c.primaryForeground, size: 20),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Text('IronWatch', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
                  Text(org?.name ?? 'Webyne', style: TextStyle(fontSize: 11, color: c.mutedForeground), maxLines: 1, overflow: TextOverflow.ellipsis),
                ]),
              ),
              IconButton(onPressed: () => Navigator.pop(context), icon: const Icon(Icons.close, size: 18)),
            ]),
          ),
          Divider(color: dark ? hsl(217, 33, 14) : c.border),
          Expanded(
            child: ListView(padding: const EdgeInsets.fromLTRB(8, 4, 8, 16), children: [
              for (final (title, items) in menuSections) ...[
                if (title != null) Padding(padding: const EdgeInsets.fromLTRB(12, 14, 12, 4), child: Eyebrow(title, size: 10, color: c.mutedForeground.withValues(alpha: 0.7))),
                for (final m in items)
                  _NavTile(m: m, active: m.href == '/dashboard' ? location == '/dashboard' : location.startsWith(m.href), onTap: () {
                    Navigator.pop(context);
                    context.go(m.href);
                  }),
              ],
            ]),
          ),
        ]),
      ),
    );
  }
}

class _NavTile extends StatelessWidget {
  const _NavTile({required this.m, required this.active, required this.onTap});
  final MenuItemDef m;
  final bool active;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    final dark = Theme.of(context).brightness == Brightness.dark;
    return InkWell(
      borderRadius: BorderRadius.circular(8),
      onTap: onTap,
      child: Container(
        decoration: BoxDecoration(color: active ? (dark ? Iw.sidebarAccent : hsl(199, 60, 94)) : null, borderRadius: BorderRadius.circular(8)),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
        child: Row(children: [
          Icon(m.icon, size: 18, color: active ? c.primary : c.mutedForeground),
          const SizedBox(width: 12),
          Text(m.label, style: TextStyle(fontSize: 14, fontWeight: active ? FontWeight.w600 : FontWeight.w500, color: active ? c.foreground : c.foreground.withValues(alpha: 0.85))),
        ]),
      ),
    );
  }
}

/// ⌘K search of the web: servers by name, IP, serial or model
class _AssetSearch extends SearchDelegate<void> {
  @override
  String get searchFieldLabel => 'Search servers, IPs, serials…';
  @override
  List<Widget> buildActions(BuildContext context) => [if (query.isNotEmpty) IconButton(onPressed: () => query = '', icon: const Icon(Icons.close))];
  @override
  Widget buildLeading(BuildContext context) => IconButton(onPressed: () => close(context, null), icon: const Icon(Icons.arrow_back));
  @override
  Widget buildResults(BuildContext context) => buildSuggestions(context);
  @override
  Widget buildSuggestions(BuildContext context) {
    if (query.trim().length < 2) return const SizedBox.shrink();
    return Consumer(builder: (context, ref, _) {
      final page = ref.watch(assetsProvider(AssetQuery(search: query.trim())));
      return page.when(
        loading: () => const LinearProgressIndicator(),
        error: (e, _) => ListTile(title: Text(errorText(e))),
        data: (p) => ListView(children: [
          for (final a in p.items)
            ListTile(
              leading: Icon(Icons.dns_outlined, color: statusColor(a.status)),
              title: Text(a.title),
              subtitle: Text([a.subtitle, a.ipmiAddress ?? a.ipAddress].where((s) => s != null && s.isNotEmpty).join(' · ')),
              onTap: () {
                close(context, null);
                context.go('/servers/${a.id}');
              },
            ),
        ]),
      );
    });
  }
}

/// Light / dark, like the sun / moon button in the web header; follows the phone until switched
class ThemeModeNotifier extends Notifier<ThemeMode> {
  @override
  ThemeMode build() => ThemeMode.system;
  void toggle() {
    final dark = state == ThemeMode.dark || (state == ThemeMode.system && WidgetsBinding.instance.platformDispatcher.platformBrightness == Brightness.dark);
    state = dark ? ThemeMode.light : ThemeMode.dark;
  }
}

final themeModeProvider = NotifierProvider<ThemeModeNotifier, ThemeMode>(ThemeModeNotifier.new);

/// Pages that still live on the web app only
class WebOnlyScreen extends StatelessWidget {
  const WebOnlyScreen({super.key, required this.title});
  final String title;
  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    return AppChrome(
      child: Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Icon(Icons.construction_outlined, size: 40, color: c.mutedForeground),
            const SizedBox(height: 12),
            Text(title, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
            const SizedBox(height: 6),
            Text('This page is being brought into the app; until then it is on the web app.', textAlign: TextAlign.center, style: TextStyle(color: c.mutedForeground)),
          ]),
        ),
      ),
    );
  }
}
