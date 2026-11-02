import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../app/chrome.dart';
import '../app/theme.dart';
import '../core/app_lock.dart';
import '../core/auth.dart';
import '../core/config.dart';
import 'widgets.dart';

/// Who is signed in, the organization, app lock, sign out — the avatar menu of the web header (staff, with the
/// web's frame) and the customer "Account" page (inside the portal tabs).
class MoreScreen extends ConsumerStatefulWidget {
  const MoreScreen({super.key, this.title = 'Account', this.extra = const [], this.chrome = true});
  final String title;
  final List<Widget> extra;
  final bool chrome;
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
    final c = iw(context);
    final auth = ref.watch(authProvider);
    final user = auth.user;
    final body = ListView(
      padding: const EdgeInsets.fromLTRB(16, 18, 16, 24),
      children: [
        PageTitle(widget.title, subtitle: user?.email),
        const SizedBox(height: 16),
        IwCard(
          padding: const EdgeInsets.all(14),
          child: Row(children: [
            Container(
              width: 44,
              height: 44,
              decoration: BoxDecoration(shape: BoxShape.circle, gradient: LinearGradient(colors: [c.primary, hsl(252, 85, 62)])),
              alignment: Alignment.center,
              child: Text((user?.name.isNotEmpty == true ? user!.name[0] : '?').toUpperCase(), style: TextStyle(color: c.primaryForeground, fontWeight: FontWeight.w700, fontSize: 16)),
            ),
            const SizedBox(width: 12),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(user?.name ?? '', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15)), Text(user?.email ?? '', style: TextStyle(fontSize: 12, color: c.mutedForeground))])),
          ]),
        ),
        const SizedBox(height: 10),
        IwCard(
          padding: EdgeInsets.zero,
          child: ListTile(
            leading: Icon(Icons.business_outlined, color: c.primary),
            title: const Text('Organization'),
            subtitle: Text(auth.currentOrg?.name ?? ''),
            trailing: auth.organizations.length > 1 ? const Icon(Icons.unfold_more) : null,
            onTap: auth.organizations.length > 1 ? () => _pickOrganization(auth) : null,
          ),
        ),
        const SizedBox(height: 10),
        for (final w in widget.extra) ...[w, const SizedBox(height: 10)],
        IwCard(
          padding: EdgeInsets.zero,
          child: SwitchListTile(
            secondary: Icon(Icons.fingerprint, color: c.primary),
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
        const SizedBox(height: 10),
        IwCard(
          padding: EdgeInsets.zero,
          child: ListTile(
            leading: const Icon(Icons.logout, color: Iw.offline),
            title: const Text('Sign out', style: TextStyle(color: Iw.offline)),
            onTap: () => ref.read(authProvider.notifier).logout(),
          ),
        ),
        const SizedBox(height: 24),
        Center(child: Text('IronWatch ${AppConfig.appVersion} · ${AppConfig.baseUrl.replaceFirst(RegExp(r'^https?://'), '')}', style: TextStyle(color: c.mutedForeground, fontSize: 12))),
      ],
    );
    return widget.chrome ? AppChrome(child: body) : Scaffold(body: SafeArea(child: body));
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
