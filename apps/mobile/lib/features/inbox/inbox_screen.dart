import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/chrome.dart';
import '../../app/theme.dart';
import '../../core/auth.dart';
import '../../core/format.dart';
import '../../core/repo.dart';
import '../widgets.dart';

/// The web's Notifications page: what IronWatch told the organization, newest first; a tap opens the server.
class InboxScreen extends ConsumerWidget {
  const InboxScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = iw(context);
    final inbox = ref.watch(inboxProvider);
    return AppChrome(
      child: RefreshIndicator(
        onRefresh: () => ref.refresh(inboxProvider.future),
        child: ListView(padding: const EdgeInsets.fromLTRB(16, 18, 16, 24), children: [
          PageTitle(
            'Notifications',
            subtitle: 'Everything IronWatch told your organization in the last 90 days',
            trailing: (inbox.valueOrNull?.unread ?? 0) > 0
                ? IwButton('Mark all read', onTap: () async {
                    await ref.read(apiProvider).post('/inbox/read-all');
                    ref.invalidate(inboxProvider);
                    ref.invalidate(unreadProvider);
                  })
                : null,
          ),
          const SizedBox(height: 16),
          AsyncBody<InboxPage>(
            value: inbox,
            onRetry: () => ref.invalidate(inboxProvider),
            emptyWhen: (p) => p.items.isEmpty,
            emptyText: 'No notices in the last 90 days',
            builder: (p) => IwCard(
              padding: EdgeInsets.zero,
              child: Column(children: [
                for (var i = 0; i < p.items.length; i++)
                  InkWell(
                    onTap: () async {
                      final n = p.items[i];
                      if (!n.read) {
                        await ref.read(apiProvider).post('/inbox/${n.id}/read');
                        ref.invalidate(inboxProvider);
                        ref.invalidate(unreadProvider);
                      }
                      if (!context.mounted) return;
                      if (n.assetId != null) {
                        context.go('/servers/${n.assetId}');
                      } else if (n.link == '/alerts') {
                        context.go('/alerts');
                      }
                    },
                    child: Container(
                      decoration: BoxDecoration(border: i == 0 ? null : Border(top: BorderSide(color: c.border))),
                      padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Padding(padding: const EdgeInsets.only(top: 6), child: Container(width: 8, height: 8, decoration: BoxDecoration(color: p.items[i].read ? Colors.transparent : severityColor(p.items[i].severity), shape: BoxShape.circle))),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Row(children: [
                              Expanded(child: Text(p.items[i].title, style: TextStyle(fontWeight: p.items[i].read ? FontWeight.w500 : FontWeight.w700, fontSize: 15))),
                              Text(timeAgo(p.items[i].createdAt), style: TextStyle(fontSize: 11, color: c.mutedForeground)),
                            ]),
                            const SizedBox(height: 4),
                            Text(p.items[i].message, style: TextStyle(fontSize: 13, color: c.foreground.withValues(alpha: 0.85)), maxLines: 3, overflow: TextOverflow.ellipsis),
                            if (p.items[i].assetHostname != null) Padding(padding: const EdgeInsets.only(top: 4), child: Text(p.items[i].assetHostname!, style: TextStyle(fontSize: 12, color: c.mutedForeground))),
                          ]),
                        ),
                      ]),
                    ),
                  ),
              ]),
            ),
          ),
        ]),
      ),
    );
  }
}
