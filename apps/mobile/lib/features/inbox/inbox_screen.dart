import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/theme.dart';
import '../../core/auth.dart';
import '../../core/format.dart';
import '../../core/repo.dart';
import '../widgets.dart';

/// The notification inbox: what IronWatch told the organization, newest first; a tap opens the server.
class InboxScreen extends ConsumerWidget {
  const InboxScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final inbox = ref.watch(inboxProvider);
    return Scaffold(
      appBar: AppBar(
        title: const Text('Inbox'),
        actions: [
          if ((inbox.valueOrNull?.unread ?? 0) > 0)
            TextButton(
              onPressed: () async {
                await ref.read(apiProvider).post('/inbox/read-all');
                ref.invalidate(inboxProvider);
                ref.invalidate(unreadProvider);
              },
              child: const Text('Mark all read'),
            ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: () => ref.refresh(inboxProvider.future),
        child: AsyncBody<InboxPage>(
          value: inbox,
          onRetry: () => ref.invalidate(inboxProvider),
          emptyWhen: (p) => p.items.isEmpty,
          emptyText: 'No notices in the last 90 days',
          builder: (p) => ListView.separated(
            padding: const EdgeInsets.all(16),
            itemCount: p.items.length,
            separatorBuilder: (_, __) => const SizedBox(height: 8),
            itemBuilder: (_, i) {
              final n = p.items[i];
              return Card(
                child: ListTile(
                  leading: Icon(Icons.circle, size: 10, color: n.read ? Colors.transparent : severityColor(n.severity)),
                  title: Text(n.title, style: TextStyle(fontWeight: n.read ? FontWeight.w500 : FontWeight.w700)),
                  subtitle: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(n.message, maxLines: 3, overflow: TextOverflow.ellipsis),
                    const SizedBox(height: 4),
                    Text([if (n.assetHostname != null) n.assetHostname!, timeAgo(n.createdAt)].join(' · '), style: const TextStyle(color: IwColors.muted, fontSize: 11)),
                  ]),
                  onTap: () async {
                    if (!n.read) {
                      await ref.read(apiProvider).post('/inbox/${n.id}/read');
                      ref.invalidate(inboxProvider);
                      ref.invalidate(unreadProvider);
                    }
                    if (n.assetId != null && context.mounted) {
                      context.go('/servers/${n.assetId}');
                    } else if (n.link == '/alerts' && context.mounted) {
                      context.go('/alerts');
                    }
                  },
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}
