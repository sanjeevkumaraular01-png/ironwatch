'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import { ArrowRight, Building2, Gauge, MapPin, RadioTower, Zap } from 'lucide-react';
import { apiGet } from '@/lib/api';
import { cn } from '@/lib/utils';
import { UsageBar } from '@/components/locations/locations-shared';

export interface Overview {
  agents: { total: number; online: number; devices: number; offline: Array<{ name: string; lastSeenAt: string | null }> };
  fleet: { devices: number; up: number; down: number; customers: number; rented: number; suspended: number; alerts24h: number; openAlerts: number; powerW: number; powerA: number };
  locations: Array<{ id: string; name: string; devices: number; up: number; down: number; powerA: number; powerW: number; rackPercent: number | null; racks: number }>;
  unlinkedLocations: number;
  topPower: Array<{ id: string; hostname: string | null; model: string; watts: number }>;
  activity: Array<{ id: string; at: string; label: string; tone: 'good' | 'warn' | 'bad' | 'info'; actor: string; target: string | null; href: string | null }> | null;
  security: { serious: number; warnings: number; score: number } | null;
}

export function useOverview() {
  return useQuery({ queryKey: ['dashboard-overview'], queryFn: () => apiGet<Overview>('/dashboard/overview'), refetchInterval: 30_000, staleTime: 15_000 });
}

/** The two operations cards under the heading: DC agents and the fleet at a glance. */
export function OpsStrip({ data }: { data?: Overview }) {
  const allOnline = !!data && data.agents.total > 0 && data.agents.online === data.agents.total;
  return (
    <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
      <Link href="/agents" className="group rounded-2xl border border-border bg-card p-5 transition-colors hover:border-primary/40">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            <RadioTower className="h-4 w-4 text-primary" /> DC agents
          </span>
          {data && (
            <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', data.agents.total === 0 ? 'bg-muted text-muted-foreground' : allOnline ? 'bg-emerald-500/15 text-emerald-400' : 'bg-red-500/15 text-red-400')}>
              {data.agents.total === 0 ? 'none yet' : allOnline ? 'all online' : `${data.agents.total - data.agents.online} offline`}
            </span>
          )}
        </div>
        <p className="mt-3 text-3xl font-bold tabular-nums">
          {data ? `${data.agents.online}/${data.agents.total}` : '—'} <span className="text-sm font-normal text-muted-foreground">agents online</span>
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {data ? `${data.agents.devices} device${data.agents.devices === 1 ? '' : 's'} reached through agents` : ' '}
          {data?.agents.offline.length ? ` · offline: ${data.agents.offline.map((a) => a.name).join(', ')}` : ''}
        </p>
      </Link>

      <div className="rounded-2xl border border-border bg-card p-5">
        <span className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
          <Gauge className="h-4 w-4 text-primary" /> System overview
        </span>
        <p className="mt-3 text-3xl font-bold tabular-nums">
          {data?.fleet.devices ?? '—'} <span className="text-sm font-normal text-muted-foreground">managed devices</span>
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-semibold">
          <Chip href="/customers">Customers {data?.fleet.customers ?? '—'}</Chip>
          <Chip href="/customers">Rented {data?.fleet.rented ?? '—'}</Chip>
          <Chip href="/assets" tone={data?.fleet.suspended ? 'warn' : undefined}>Suspended {data?.fleet.suspended ?? '—'}</Chip>
          <Chip href="/alerts" tone={data?.fleet.openAlerts ? 'bad' : undefined}>Alerts / 24 h {data?.fleet.alerts24h ?? '—'}</Chip>
          <Chip href="/locations">
            <Zap className="mr-0.5 inline h-3 w-3 text-amber-400" />
            {data ? `${data.fleet.powerA} A` : '—'}
          </Chip>
        </div>
      </div>
    </div>
  );
}

function Chip({ href, tone, children }: { href: string; tone?: 'warn' | 'bad'; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className={cn(
        'rounded-md border px-2 py-1 transition-colors hover:border-primary/50',
        tone === 'bad' ? 'border-red-500/40 bg-red-500/10 text-red-300' : tone === 'warn' ? 'border-amber-500/40 bg-amber-500/10 text-amber-300' : 'border-border bg-background/40 text-foreground',
      )}
    >
      {children}
    </Link>
  );
}

/** Locations like a NOC wall: rack space, power and up/down per data center. */
export function LocationsPanel({ data }: { data?: Overview }) {
  const rows = data?.locations ?? [];
  return (
    <section className="rounded-2xl border border-border bg-card p-5 xl:col-span-2">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <MapPin className="h-4 w-4 text-primary" /> Locations
        </h2>
        <Link href="/locations" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          All locations <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
      {!rows.length ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          {data?.unlinkedLocations ? (
            <>
              Your servers name {data.unlinkedLocations} data center{data.unlinkedLocations === 1 ? '' : 's'}.{' '}
              <Link href="/locations" className="text-primary hover:underline">
                Set them up
              </Link>{' '}
              to see rack space and power here.
            </>
          ) : (
            'No locations yet.'
          )}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="pb-2 font-medium">Location</th>
                <th className="pb-2 font-medium">Rack space</th>
                <th className="pb-2 text-right font-medium">Power</th>
                <th className="pb-2 text-right font-medium">Devices</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((l) => (
                <tr key={l.id} className="border-t border-border/60">
                  <td className="py-2.5">
                    <Link href={`/locations/${l.id}`} className="flex items-center gap-2 font-medium hover:text-primary">
                      <Building2 className="h-3.5 w-3.5 text-muted-foreground" /> {l.name}
                    </Link>
                  </td>
                  <td className="py-2.5">
                    <div className="flex items-center gap-2">
                      <span className="w-12 text-xs tabular-nums">{l.rackPercent === null ? '—' : `${l.rackPercent}%`}</span>
                      <UsageBar percent={l.rackPercent} className="w-24" />
                    </div>
                  </td>
                  <td className="py-2.5 text-right tabular-nums">{l.powerA} A</td>
                  <td className="py-2.5 text-right text-xs tabular-nums">
                    <span className="text-emerald-400">↑ {l.up}</span> <span className={l.down ? 'text-red-400' : 'text-muted-foreground'}>↓ {l.down}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function TopPowerPanel({ data }: { data?: Overview }) {
  const rows = data?.topPower ?? [];
  const max = rows[0]?.watts ?? 1;
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <Zap className="h-4 w-4 text-amber-400" /> Top servers by power
      </h2>
      {!rows.length ? (
        <p className="py-6 text-center text-sm text-muted-foreground">No power readings in the last 30 minutes.</p>
      ) : (
        <ul className="space-y-2.5">
          {rows.map((s) => (
            <li key={s.id}>
              <Link href={`/assets/${s.id}`} className="block rounded-lg px-1 py-0.5 hover:bg-accent/40">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate font-medium">{s.hostname}</span>
                  <span className="shrink-0 tabular-nums text-amber-300">{s.watts} W</span>
                </div>
                <span className="mt-1 block h-1 rounded-full bg-muted">
                  <span className="block h-1 rounded-full bg-amber-400/80" style={{ width: `${(s.watts / max) * 100}%` }} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const TONE_DOT = { good: 'bg-emerald-500', warn: 'bg-amber-500', bad: 'bg-red-500', info: 'bg-primary' } as const;
const TONE_TEXT = { good: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10', warn: 'text-amber-300 border-amber-500/30 bg-amber-500/10', bad: 'text-red-300 border-red-500/30 bg-red-500/10', info: 'text-sky-300 border-sky-500/30 bg-sky-500/10' } as const;

/** Who did what, newest first (admins). */
export function ActivityFeed({ items }: { items: NonNullable<Overview['activity']> }) {
  if (!items.length) return <p className="py-6 text-center text-sm text-muted-foreground">No activity yet.</p>;
  return (
    <ol className="divide-y divide-border/60">
      {items.map((a) => {
        const body = (
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span className={cn('h-2 w-2 shrink-0 rounded-full', TONE_DOT[a.tone])} />
            <span className={cn('rounded-md border px-1.5 py-0.5 text-[11px] font-medium', TONE_TEXT[a.tone])}>{a.label}</span>
            {a.target && <span className="font-medium text-foreground">{a.target}</span>}
            <span className="text-muted-foreground">by {a.actor}</span>
            <span className="ml-auto shrink-0 text-xs text-muted-foreground">{formatDistanceToNow(new Date(a.at), { addSuffix: true })}</span>
          </span>
        );
        return (
          <li key={a.id} className="py-2">
            {a.href ? (
              <Link href={a.href} className="block rounded-lg px-1 hover:bg-accent/40">
                {body}
              </Link>
            ) : (
              <div className="px-1">{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
