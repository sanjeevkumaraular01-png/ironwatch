import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../app/theme.dart';
import '../core/app_lock.dart';
import '../core/auth.dart';

/// Milestone 0: the pages exist and the pipeline works; each is filled in with its real content in milestone 1.
class _Soon extends StatelessWidget {
  const _Soon(this.title, this.icon);
  final String title;
  final IconData icon;
  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: Center(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Icon(icon, size: 40, color: IwColors.muted),
          const SizedBox(height: 12),
          Text('$title is next', style: const TextStyle(color: IwColors.muted)),
        ]),
      ),
    );
  }
}

class DashboardScreen extends StatelessWidget {
  const DashboardScreen({super.key});
  @override
  Widget build(BuildContext context) => const _Soon('Dashboard', Icons.dashboard_outlined);
}

class ServersScreen extends StatelessWidget {
  const ServersScreen({super.key});
  @override
  Widget build(BuildContext context) => const _Soon('Servers', Icons.dns_outlined);
}

class ServerScreen extends StatelessWidget {
  const ServerScreen({super.key, required this.id});
  final String id;
  @override
  Widget build(BuildContext context) => const _Soon('Server', Icons.dns_outlined);
}

class AlertsScreen extends StatelessWidget {
  const AlertsScreen({super.key});
  @override
  Widget build(BuildContext context) => const _Soon('Alerts', Icons.notifications_active_outlined);
}

class InboxScreen extends StatelessWidget {
  const InboxScreen({super.key});
  @override
  Widget build(BuildContext context) => const _Soon('Inbox', Icons.inbox_outlined);
}

class PortalServersScreen extends StatelessWidget {
  const PortalServersScreen({super.key});
  @override
  Widget build(BuildContext context) => const _Soon('My servers', Icons.dns_outlined);
}

class PortalServerScreen extends StatelessWidget {
  const PortalServerScreen({super.key, required this.id});
  final String id;
  @override
  Widget build(BuildContext context) => const _Soon('Server', Icons.dns_outlined);
}

class PortalUptimeScreen extends StatelessWidget {
  const PortalUptimeScreen({super.key});
  @override
  Widget build(BuildContext context) => const _Soon('Uptime', Icons.show_chart);
}

class PortalAccountScreen extends ConsumerWidget {
  const PortalAccountScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) => const MoreScreen(title: 'Account');
}

/// Who is signed in, the organization, app lock, sign out.
class MoreScreen extends ConsumerStatefulWidget {
  const MoreScreen({super.key, this.title = 'More'});
  final String title;
  @override
  ConsumerState<MoreScreen> createState() => _MoreScreenState();
}

class _MoreScreenState extends ConsumerState<MoreScreen> {
  bool? _lock;
  bool _canLock = false;

  @override
  void initState() {
    super.initState();
    Future.wait([AppLock.isEnabled(), AppLock.canLock()]).then((v) {
      if (!mounted) return;
      setState(() {
        _lock = v[0];
        _canLock = v[1];
      });
    });
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    final user = auth.user;
    return Scaffold(
      appBar: AppBar(title: Text(widget.title)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: ListTile(
              leading: CircleAvatar(backgroundColor: IwColors.accent.withValues(alpha: 0.2), child: Text((user?.name.isNotEmpty == true ? user!.name[0] : '?').toUpperCase(), style: const TextStyle(color: IwColors.accent, fontWeight: FontWeight.w700))),
              title: Text(user?.name ?? ''),
              subtitle: Text(user?.email ?? ''),
            ),
          ),
          const SizedBox(height: 12),
          if (auth.organizations.length > 1)
            Card(
              child: ListTile(
                leading: const Icon(Icons.business_outlined),
                title: const Text('Organization'),
                subtitle: Text(auth.currentOrg?.name ?? ''),
                trailing: const Icon(Icons.unfold_more),
                onTap: () => _pickOrganization(auth),
              ),
            )
          else
            Card(child: ListTile(leading: const Icon(Icons.business_outlined), title: const Text('Organization'), subtitle: Text(auth.currentOrg?.name ?? ''))),
          const SizedBox(height: 12),
          Card(
            child: SwitchListTile(
              secondary: const Icon(Icons.fingerprint),
              title: const Text('App lock'),
              subtitle: Text(_canLock ? 'Fingerprint, face or PIN after 5 minutes away' : 'Set a screen lock on the phone to use this'),
              value: (_lock ?? true) && _canLock,
              onChanged: _canLock
                  ? (v) async {
                      await AppLock.setEnabled(v);
                      setState(() => _lock = v);
                    }
                  : null,
            ),
          ),
          const SizedBox(height: 12),
          Card(
            child: ListTile(
              leading: const Icon(Icons.logout, color: IwColors.offline),
              title: const Text('Sign out', style: TextStyle(color: IwColors.offline)),
              onTap: () => ref.read(authProvider.notifier).logout(),
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _pickOrganization(AuthState auth) async {
    final id = await showModalBottomSheet<String>(
      context: context,
      builder: (_) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          children: [
            for (final o in auth.organizations)
              ListTile(title: Text(o.name), subtitle: Text(o.role), selected: o.id == auth.currentOrgId, onTap: () => Navigator.pop(context, o.id)),
          ],
        ),
      ),
    );
    if (id != null) await ref.read(authProvider.notifier).switchOrganization(id);
  }
}
