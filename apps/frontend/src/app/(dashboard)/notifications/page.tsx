'use client';

import { useState } from 'react';
import Link from 'next/link';
import { format, formatDistanceToNow } from 'date-fns';
import { Bell, CheckCheck, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { EmptyState } from '@/components/ui/empty-state';
import { SEVERITY_ICON } from '@/components/layout/notification-bell';
import { useInbox, useMarkAllRead, useMarkRead } from '@/hooks/use-inbox';

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'unread', label: 'Unread' },
  { key: 'CRITICAL', label: 'Critical' },
  { key: 'WARNING', label: 'Warnings' },
  { key: 'INFO', label: 'Info' },
] as const;

/** Every notice IronWatch sent in the last 90 days: alerts, security, hardware changes, warranty, reports. */
export default function NotificationsPage() {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['key']>('all');
  const query = filter === 'unread' ? { unread: true } : filter === 'all' ? {} : { severity: filter };
  const { data, isLoading, fetchNextPage, hasNextPage, isFetchingNextPage } = useInbox(query);
  const markRead = useMarkRead();
  const markAll = useMarkAllRead();
  const items = data?.pages.flatMap((p) => p.items) ?? [];
  const unread = data?.pages[0]?.unread ?? 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Notifications</h1>
          <p className="text-sm text-muted-foreground">
            Everything IronWatch told your team in the last 90 days: alerts, sign-in and security notices, hardware changes, warranty and reports. Kept
            here even when no channel was set up.
          </p>
        </div>
        {unread > 0 && (
          <button onClick={() => markAll.mutate()} disabled={markAll.isPending} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-medium hover:bg-accent disabled:opacity-50">
            <CheckCheck className="h-4 w-4" /> Mark all as read ({unread})
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5" role="tablist">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            role="tab"
            aria-selected={filter === f.key}
            onClick={() => setFilter(f.key)}
            className={cn('rounded-full border px-3 py-1 text-sm', filter === f.key ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-border text-muted-foreground hover:text-foreground')}
          >
            {f.label}
          </button>
        ))}
      </div>

      {isLoading ? null : items.length === 0 ? (
        <EmptyState icon={Bell} title={filter === 'unread' ? 'Nothing unread' : 'No notifications'} description="New alerts and notices appear here as IronWatch sends them." />
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {items.map((n) => {
            const { Icon, cls } = SEVERITY_ICON[n.severity] ?? SEVERITY_ICON.INFO;
            const body = (
              <>
                <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', cls)} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className={cn('text-sm', n.read ? 'text-foreground/80' : 'font-semibold text-foreground')}>{n.title}</span>
                    {n.assetHostname && <span className="text-xs text-muted-foreground">{n.assetHostname}</span>}
                  </div>
                  <p className="mt-0.5 whitespace-pre-line text-sm text-muted-foreground">{n.message}</p>
                  <p className="mt-1 text-xs text-muted-foreground" title={format(new Date(n.createdAt), 'PPpp')}>
                    {formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}
                  </p>
                </div>
                {!n.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
              </>
            );
            const cls2 = cn('flex gap-3 px-4 py-3', !n.read && 'bg-primary/5');
            return (
              <li key={n.id}>
                {n.link ? (
                  <Link href={n.link} onClick={() => !n.read && markRead.mutate(n.id)} className={cn(cls2, 'hover:bg-accent')}>
                    {body}
                  </Link>
                ) : (
                  <button onClick={() => !n.read && markRead.mutate(n.id)} className={cn(cls2, 'w-full text-left hover:bg-accent')}>
                    {body}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {hasNextPage && (
        <button onClick={() => fetchNextPage()} disabled={isFetchingNextPage} className="flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm hover:bg-accent disabled:opacity-50">
          {isFetchingNextPage && <Loader2 className="h-4 w-4 animate-spin" />} Show older
        </button>
      )}
    </div>
  );
}
