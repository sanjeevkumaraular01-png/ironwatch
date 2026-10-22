'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import { ArrowUpRight, Cpu, HardDrive, MemoryStick, Server } from 'lucide-react';
import { apiGet } from '@/lib/api';
import { cn } from '@/lib/utils';
import { STATUS, gb, usePortalMe, type PortalServer } from '@/components/portal/portal-shared';

export default function PortalHome() {
  const { data: me } = usePortalMe();
  const { data: servers, isLoading } = useQuery({ queryKey: ['portal-servers'], queryFn: () => apiGet<PortalServer[]>('/portal/servers'), refetchInterval: 60_000 });

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Welcome</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight md:text-3xl">{me?.customer?.name ?? 'Your servers'}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {servers ? `${servers.length} server${servers.length === 1 ? '' : 's'}` : 'Loading…'}
          {me?.customer && ` · you can ${[me.customer.permissions.includes('power') && 'power on/off and restart', me.customer.permissions.includes('kvm') && 'open the console'].filter(Boolean).join(' and ') || 'view your servers'}`}
        </p>
      </div>

      {isLoading ? (
        <div className="grid gap-4 md:grid-cols-2">
          {[0, 1].map((i) => (
            <div key={i} className="h-44 animate-pulse rounded-2xl border border-border bg-card" />
          ))}
        </div>
      ) : !servers?.length ? (
        <div className="rounded-2xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">
          <Server className="mx-auto mb-3 h-8 w-8" />
          No servers are assigned to your account yet. Please contact support.
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {servers.map((s) => {
            const st = STATUS[s.status] ?? STATUS.UNKNOWN;
            return (
              <Link key={s.id} href={`/portal/servers/${s.id}`} className="group rounded-2xl border border-border bg-card p-5 transition-all hover:-translate-y-0.5 hover:border-primary/40">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-lg font-semibold">{s.hostname}</p>
                    <p className="truncate text-sm text-muted-foreground">{[s.vendor, s.model].filter(Boolean).join(' ') || 'Server'}</p>
                  </div>
                  <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs font-medium', st.text)}>
                    <span className={cn('h-2 w-2 rounded-full', st.dot, s.status === 'ONLINE' && 'live-dot')} /> {st.label}
                  </span>
                  {s.suspendedAt && <span className="shrink-0 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-300">Suspended</span>}
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
                  <Fact icon={Cpu} label="CPU" value={s.hardware?.cores ? `${s.hardware.cores} cores` : '—'} />
                  <Fact icon={MemoryStick} label="RAM" value={gb(s.hardware?.ramGB ?? null)} />
                  <Fact icon={HardDrive} label="Storage" value={gb(s.hardware?.storageGB ?? null)} />
                </div>
                <div className="mt-4 flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-mono">{s.ipAddress ?? ''}</span>
                  <span className="inline-flex items-center gap-1">
                    {s.lastSeenAt ? `seen ${formatDistanceToNow(new Date(s.lastSeenAt), { addSuffix: true })}` : ''}
                    <ArrowUpRight className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Fact({ icon: Icon, label, value }: { icon: React.ElementType; label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border/70 bg-background/30 px-3 py-2">
      <p className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-muted-foreground">
        <Icon className="h-3 w-3" /> {label}
      </p>
      <p className="mt-0.5 font-semibold tabular-nums text-foreground">{value}</p>
    </div>
  );
}
