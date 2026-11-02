import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../app/theme.dart';
import '../core/app_lock.dart';
import '../core/auth.dart';
import '../core/config.dart';

/// Who is signed in, the organization, app lock, sign out (staff "More" and the customer "Account" page).
class MoreScreen extends ConsumerStatefulWidget {
  const MoreScreen({super.key, this.title = 'More', this.extra = const []});
  final String title;
  final List<Widget> extra;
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
              leading: CircleAvatar(
                backgroundColor: IwColors.accent.withValues(alpha: 0.2),
                child: Text((user?.name.isNotEmpty == true ? user!.name[0] : '?').toUpperCase(), style: const TextStyle(color: IwColors.accent, fontWeight: FontWeight.w700)),
              ),
              title: Text(user?.name ?? ''),
              subtitle: Text(user?.email ?? ''),
            ),
          ),
          const SizedBox(height: 12),
          Card(
            child: ListTile(
              leading: const Icon(Icons.business_outlined),
              title: const Text('Organization'),
              subtitle: Text(auth.currentOrg?.name ?? ''),
              trailing: auth.organizations.length > 1 ? const Icon(Icons.unfold_more) : null,
              onTap: auth.organizations.length > 1 ? () => _pickOrganization(auth) : null,
            ),
          ),
          const SizedBox(height: 12),
          for (final w in widget.extra) ...[w, const SizedBox(height: 12)],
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
          const SizedBox(height: 24),
          Center(child: Text('IronWatch ${AppConfig.appVersion} · ${AppConfig.baseUrl.replaceFirst(RegExp(r'^https?://'), '')}', style: const TextStyle(color: IwColors.muted, fontSize: 12))),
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

/// Milestone 2 brings the native viewer; until then the page says so.
class ConsoleScreen extends StatelessWidget {
  const ConsoleScreen({super.key, required this.assetId});
  final String assetId;
  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Console')),
      body: const Center(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Icon(Icons.monitor_outlined, size: 40, color: IwColors.muted),
            SizedBox(height: 12),
            Text('The console viewer comes in the next app update. Until then, open the console on the web app.', textAlign: TextAlign.center, style: TextStyle(color: IwColors.muted)),
          ]),
        ),
      ),
    );
  }
}
