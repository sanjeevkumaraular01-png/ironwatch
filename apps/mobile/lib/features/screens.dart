import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../app/chrome.dart';
import '../app/theme.dart';
import '../core/app_lock.dart';
import '../core/api.dart';
import '../core/auth.dart';
import '../core/config.dart';
import '../core/push.dart';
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
        const PushTile(),
        const SizedBox(height: 10),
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

/// Alerts on this phone: where push stands, the lowest severity it gets, a test, turning it on again.
class PushTile extends ConsumerWidget {
  const PushTile({super.key});

  static const severities = [('CRITICAL', 'Critical only', 'Servers down, failed hardware, security notices'), ('WARNING', 'Warning and above', 'Also degraded servers, sensors out of range, warranties'), ('INFO', 'Everything', 'Also informational notices')];

  static String label(PushState p) {
    switch (p.status) {
      case PushStatus.unknown:
        return 'Checking…';
      case PushStatus.on:
        return 'On · ${severities.firstWhere((s) => s.$1 == p.minSeverity, orElse: () => severities[1]).$2}';
      case PushStatus.off:
        return 'Off on this phone';
      case PushStatus.denied:
        return 'Off · ${p.detail ?? 'not allowed'}';
      case PushStatus.serverOff:
      case PushStatus.unavailable:
      case PushStatus.error:
        return p.detail ?? 'Not available';
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = iw(context);
    final p = ref.watch(pushProvider);
    final on = p.status == PushStatus.on;
    return IwCard(
      padding: EdgeInsets.zero,
      child: ListTile(
        leading: Icon(on ? Icons.notifications_active_outlined : Icons.notifications_off_outlined, color: on ? c.primary : c.mutedForeground),
        title: const Text('Alerts on this phone'),
        subtitle: Text(label(p)),
        trailing: const Icon(Icons.chevron_right),
        onTap: () => showModalBottomSheet(context: context, isScrollControlled: true, builder: (_) => const _PushSheet()),
      ),
    );
  }
}

class _PushSheet extends ConsumerStatefulWidget {
  const _PushSheet();
  @override
  ConsumerState<_PushSheet> createState() => _PushSheetState();
}

class _PushSheetState extends ConsumerState<_PushSheet> {
  bool _busy = false;

  Future<void> _run(Future<String?> Function() action) async {
    setState(() => _busy = true);
    String? msg;
    try {
      msg = await action();
    } catch (e) {
      msg = ApiClientMessage.of(e);
    }
    if (!mounted) return;
    setState(() => _busy = false);
    if (msg != null) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  @override
  Widget build(BuildContext context) {
    final c = iw(context);
    final p = ref.watch(pushProvider);
    final push = ref.read(pushProvider.notifier);
    final on = p.status == PushStatus.on;
    final canTurnOn = p.status == PushStatus.off || p.status == PushStatus.error || p.status == PushStatus.denied;
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('Alerts on this phone', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
          const SizedBox(height: 4),
          Text(PushTile.label(p), style: TextStyle(color: c.mutedForeground, fontSize: 12)),
          const SizedBox(height: 8),
          RadioGroup<String>(
            groupValue: p.minSeverity,
            onChanged: (v) {
              if (on && !_busy && v != null) _run(() async { await push.setMinSeverity(v); return null; });
            },
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              for (final s in PushTile.severities)
                RadioListTile<String>(value: s.$1, title: Text(s.$2), subtitle: Text(s.$3, style: const TextStyle(fontSize: 12)), dense: true, enabled: on && !_busy),
            ]),
          ),
          const SizedBox(height: 8),
          Row(children: [
            if (canTurnOn)
              FilledButton.icon(onPressed: _busy ? null : () => _run(() async { await push.init(); return ref.read(pushProvider).status == PushStatus.on ? 'Alerts are on for this phone' : ref.read(pushProvider).detail; }), icon: const Icon(Icons.notifications_active_outlined, size: 18), label: const Text('Turn on')),
            if (on) ...[
              OutlinedButton.icon(onPressed: _busy ? null : () => _run(() async { final n = await push.sendTest(); return n > 0 ? 'Test sent to $n device${n == 1 ? '' : 's'}' : 'Nothing was sent; check the server log'; }), icon: const Icon(Icons.send_outlined, size: 18), label: const Text('Send a test')),
              const SizedBox(width: 8),
              TextButton(onPressed: _busy ? null : () => _run(() async { await push.unregister(); return 'This phone no longer gets alerts'; }), child: const Text('Turn off')),
            ],
          ]),
          if (p.status == PushStatus.denied)
            Padding(padding: const EdgeInsets.only(top: 8), child: Text('Allow notifications for IronWatch under Android Settings → Apps → IronWatch → Notifications, then press Turn on.', style: TextStyle(color: c.mutedForeground, fontSize: 12))),
        ]),
      ),
    );
  }
}

/// The readable reason of an API error, for snackbars.
class ApiClientMessage {
  static String of(Object e) => ApiClient.describe(e).message;
}
