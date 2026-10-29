'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { formatDistanceToNow } from 'date-fns';
import { AlertTriangle, Bell, CheckCheck, Info, Zap } from 'lucide-react';
import { cn } from '@/lib/utils';
import { InboxItem, useInbox, useMarkAllRead, useMarkRead, useUnreadCount } from '@/hooks/use-inbox';

export const SEVERITY_ICON = {
  CRITICAL: { Icon: Zap, cls: 'text-red-500' },
  WARNING: { Icon: AlertTriangle, cls: 'text-yellow-500' },
  INFO: { Icon: Info, cls: 'text-sky-500' },
} as const;

/** Header bell: the latest notices with unread ones marked; opening one marks it read. */
export function NotificationBell() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { data: unread = 0 } = useUnreadCount();
  const { data } = useInbox({}, 8);
  const markRead = useMarkRead();
  const markAll = useMarkAllRead();
  const items = data?.pages[0]?.items ?? [];

  const openItem = (n: InboxItem) => {
    setOpen(false);
    if (!n.read) markRead.mutate(n.id);
    router.push(n.link ?? '/notifications');
  };

  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger asChild>
        <button className="relative rounded-lg p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
          <Bell className="h-4 w-4" />
          {unread > 0 && (
            <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-0.5 text-[9px] font-bold text-white shadow-[0_0_10px_hsl(0_84%_60%/0.7)]">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="z-50 w-[22rem] max-w-[calc(100vw-1rem)] rounded-lg border border-border bg-popover shadow-lg" align="end" sideOffset={8}>
          <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
            <span className="text-sm font-semibold">Notifications</span>
            {unread > 0 && (
              <button onClick={() => markAll.mutate()} className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-primary hover:bg-accent">
                <CheckCheck className="h-3.5 w-3.5" /> Mark all as read
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {items.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
                <Bell className="mb-2 h-6 w-6 opacity-50" />
                <p className="text-sm">No notifications yet</p>
              </div>
            ) : (
              items.map((n) => {
                const { Icon, cls } = SEVERITY_ICON[n.severity] ?? SEVERITY_ICON.INFO;
                return (
                  <DropdownMenu.Item
                    key={n.id}
                    onSelect={() => openItem(n)}
                    className={cn('flex cursor-pointer gap-2.5 border-b border-border px-3 py-2.5 outline-none last:border-0 hover:bg-accent focus:bg-accent', !n.read && 'bg-primary/5')}
                  >
                    <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', cls)} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start gap-2">
                        <span className={cn('line-clamp-2 flex-1 text-sm', n.read ? 'text-foreground/80' : 'font-semibold text-foreground')}>{n.title}</span>
                        {!n.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{n.assetHostname ? `${n.assetHostname} · ` : ''}{n.message}</p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">{formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}</p>
                    </div>
                  </DropdownMenu.Item>
                );
              })
            )}
          </div>
          <div className="grid grid-cols-2 border-t border-border p-1.5 text-center text-sm">
            <Link href="/notifications" onClick={() => setOpen(false)} className="rounded-md px-3 py-1.5 text-primary hover:bg-accent">
              All notifications
            </Link>
            <Link href="/alerts" onClick={() => setOpen(false)} className="rounded-md px-3 py-1.5 text-primary hover:bg-accent">
              Open alerts
            </Link>
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
