'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { format, formatDistanceToNow } from 'date-fns';
import { Activity, AlertTriangle, ArrowUpRight, Bell, Boxes, CheckCircle2, Cpu, HardDrive, MemoryStick, Monitor, Server, ShieldAlert, Zap } from 'lucide-react';
import { useAssetStats, useAssets } from '@/hooks/use-assets';
import { useRecentAlerts } from '@/hooks/use-alerts';
import { useFeatures } from '@/hooks/use-features';
import { useFleetSummary, ramText } from '@/hooks/use-fleet';
import { useCurrentUser } from '@/stores/auth.store';
import { apiGet } from '@/lib/api';
import { SeverityBadge } from '@/components/ui/severity-badge';
import { cn } from '@/lib/utils';
import { ActivityFeed, LocationsPanel, OpsStrip, TopPowerPanel, useOverview } from '@/components/dashboard/overview-panels';
import { SecurityBanner } from '@/components/security/security-checklist';

interface ActivityItem {
  id: string;
  assetId: string;
  hostname: string;
  action: string;
  performedBy?: string;
  timestamp: string;
}

const STATUS: Record<string, { dot: string; label: string }> = {
  ONLINE: { dot: 'bg-emerald-500 text-emerald-500', label: 'Online' },
  OFFLINE: { dot: 'bg-slate-500 text-slate-500', label: 'Offline' },
  DEGRADED: { dot: 'bg-amber-500 text-amber-500', label: 'Degraded' },
  CRITICAL: { dot: 'bg-red-500 text-red-500', label: 'Critical' },
  MAINTENANCE: { dot: 'bg-indigo-500 text-indigo-500', label: 'Maintenance' },
  UNKNOWN: { dot: 'bg-slate-500 text-slate-500', label: 'Unknown' },
};

function useClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export default function DashboardPage() {
  const router = useRouter();
  const user = useCurrentUser();
  const now = useClock();
  const { isEnabled } = useFeatures();
  const { data: stats, isLoading } = useAssetStats();
  const { data: alertsData } = useRecentAlerts(6);
  const { data: fleet } = useFleetSummary();
  const { data: servers } = useAssets({ limit: 8 });
  const { data: overview } = useOverview();
  const { data: activityData } = useQuery({
    queryKey: ['recent-activity'],
    queryFn: () => apiGet<{ items: ActivityItem[] }>('/assets/activity', { limit: 6 }),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  const alerts = alertsData?.items ?? [];
  const activity = activityData?.items ?? [];
  const total = stats?.total ?? 0;
  const attention = (stats?.degraded ?? 0) + (stats?.critical ?? 0);
  const healthPct = total ? Math.round(((stats?.online ?? 0) / total) * 100) : 0;
  const hour = now?.getHours() ?? 12;
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <div className="mx-auto max-w-[1600px] space-y-6">
      {/* Heading */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Command center</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-foreground md:text-3xl">
            {greeting}
            {user?.firstName ? `, ${user.firstName}` : user?.username ? `, ${user.username}` : ''}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {now ? format(now, 'EEEE, d MMMM · HH:mm') : ' '} · {total} server{total === 1 ? '' : 's'} under watch
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/assets" className="inline-flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-2 text-sm font-medium text-foreground transition-colors hover:border-primary/40">
            <Server className="h-4 w-4 text-primary" /> Servers
          </Link>
          <Link href="/inventory" className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground glow transition-opacity hover:opacity-90">
            <Boxes className="h-4 w-4" /> Inventory
          </Link>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Kpi loading={isLoading} label="Servers" value={total} sub={`${fleet?.withInventory ?? 0} with hardware inventory`} icon={Server} tone="primary" onClick={() => router.push('/assets')} />
        <Kpi loading={isLoading} label="Online" value={stats?.online ?? 0} sub={`${stats?.offline ?? 0} offline`} icon={CheckCircle2} tone="ok" onClick={() => router.push('/assets?status=ONLINE')} />
        <Kpi loading={isLoading} label="Needs attention" value={attention} sub={`${stats?.critical ?? 0} critical · ${stats?.degraded ?? 0} degraded`} icon={AlertTriangle} tone={attention ? 'warn' : 'muted'} onClick={() => router.push('/assets?status=CRITICAL')} />
        <Kpi loading={isLoading} label="Open alerts" value={stats?.activeAlerts ?? 0} sub="across all servers" icon={Bell} tone={stats?.activeAlerts ? 'crit' : 'muted'} onClick={() => router.push('/alerts')} />
      </div>

      <OpsStrip data={overview} />

      {overview?.security && <SecurityBanner serious={overview.security.serious} warnings={overview.security.warnings} />}

      <div className="grid gap-6 xl:grid-cols-3">
        <LocationsPanel data={overview} />
        <TopPowerPanel data={overview} />
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        {/* Fleet health */}
        <Panel title="Fleet health" icon={Activity}>
          <div className="flex flex-col items-center gap-5 py-2 sm:flex-row xl:flex-col 2xl:flex-row">
            <HealthRing pct={healthPct} />
            <ul className="w-full flex-1 space-y-2.5">
              {(['ONLINE', 'DEGRADED', 'CRITICAL', 'OFFLINE', 'MAINTENANCE'] as const).map((k) => {
                const v = stats ? (stats as unknown as Record<string, number>)[k.toLowerCase()] ?? 0 : 0;
                return (
                  <li key={k} className="flex items-center gap-2.5 text-sm">
                    <span className={cn('h-2 w-2 rounded-full', STATUS[k].dot)} />
                    <span className="text-muted-foreground">{STATUS[k].label}</span>
                    <span className="ml-auto font-semibold tabular-nums text-foreground">{v}</span>
                    <span className="w-16">
                      <span className="block h-1 rounded-full bg-muted">
                        <span className={cn('block h-1 rounded-full', STATUS[k].dot)} style={{ width: total ? `${(v / total) * 100}%` : 0 }} />
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </Panel>

        {/* Live servers */}
        <Panel title="Servers" icon={Server} action={<PanelLink href="/assets">All servers</PanelLink>} className="xl:col-span-2">
          {!servers?.items.length ? (
            <Empty text="No servers yet. Add one under Assets or import them from Excel." />
          ) : (
            <ul className="divide-y divide-border/70">
              {servers.items.slice(0, 7).map((a) => {
                const st = STATUS[a.status] ?? STATUS.UNKNOWN;
                return (
                  <li key={a.id}>
                    <Link href={`/assets/${a.id}`} className="group flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-accent/50">
                      <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', st.dot, a.status === 'ONLINE' && 'live-dot')} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-foreground">{a.hostname}</span>
                        <span className="block truncate text-xs text-muted-foreground">{[a.vendor, a.model].filter(Boolean).join(' ') || 'Unknown hardware'}</span>
                      </span>
                      <span className="hidden font-mono text-xs text-muted-foreground sm:block">{a.ipmiAddress || a.ipAddress}</span>
                      <span className="hidden w-24 text-right text-xs text-muted-foreground md:block">
                        {a.lastSeenAt ? formatDistanceToNow(new Date(a.lastSeenAt), { addSuffix: true }) : 'never seen'}
                      </span>
                      <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        {/* Alerts */}
        <Panel title="Open alerts" icon={ShieldAlert} action={<PanelLink href="/alerts">View all</PanelLink>} className="xl:col-span-2">
          {alerts.length === 0 ? (
            <Empty text="No open alerts. Everything looks calm." ok />
          ) : (
            <ul className="space-y-2">
              {alerts.map((alert) => (
                <li key={alert.id}>
                  <Link href="/alerts" className="flex items-start gap-3 rounded-xl border border-border/70 p-3 transition-colors hover:border-primary/30 hover:bg-accent/40">
                    <SeverityBadge severity={alert.severity} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-foreground">{alert.ruleName}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {alert.assetHostname} — {alert.message}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">{formatDistanceToNow(new Date(alert.createdAt), { addSuffix: true })}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        {/* Capacity */}
        <Panel title="Hardware in the fleet" icon={Cpu} action={<PanelLink href="/inventory">Inventory</PanelLink>}>
          <div className="grid grid-cols-2 gap-3">
            <Metric icon={Cpu} label="CPU cores" value={fleet ? fleet.cores.toLocaleString() : '—'} sub={fleet ? `${fleet.sockets} sockets` : ''} />
            <Metric icon={MemoryStick} label="Memory" value={fleet ? ramText(fleet.ramGiB) : '—'} sub={fleet ? `${fleet.dimmsPopulated}/${fleet.dimmSlots} DIMMs` : ''} />
            <Metric icon={HardDrive} label="Raw storage" value={fleet ? `${fleet.storageTB} TB` : '—'} sub={fleet ? `${fleet.driveCount} drives` : ''} />
            <Metric icon={AlertTriangle} label="Warranty soon" value={fleet ? String(fleet.warranty.expired + fleet.warranty.expiring30 + fleet.warranty.expiring90) : '—'} sub="expired or ≤ 90 days" />
          </div>
        </Panel>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Panel title="Recent activity" icon={Zap} className="xl:col-span-2">
          {overview?.activity ? (
            <ActivityFeed items={overview.activity} />
          ) : activity.length === 0 ? (
            <Empty text="No recent activity" />
          ) : (
            <ol className="relative space-y-1 border-l border-border/70 pl-5">
              {activity.map((item) => (
                <li key={item.id} className="relative">
                  <span className="absolute -left-[25px] top-3 h-2 w-2 rounded-full bg-primary shadow-[0_0_8px_hsl(var(--glow))]" />
                  <Link href={`/assets/${item.assetId}`} className="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-accent/40">
                    <span className="min-w-0 flex-1 text-sm">
                      <span className="font-medium text-foreground">{item.hostname}</span> <span className="text-muted-foreground">{item.action}</span>
                      {item.performedBy && <span className="block text-xs text-muted-foreground">by {item.performedBy}</span>}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">{formatDistanceToNow(new Date(item.timestamp), { addSuffix: true })}</span>
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </Panel>

        <Panel title="Quick actions" icon={Zap}>
          <div className="grid gap-2">
            <Action href="/assets" icon={Server} label="Add or import servers" />
            {isEnabled('kvm') && <Action href="/kvm" icon={Monitor} label="Open a KVM console" />}
            <Action href="/inventory/reports" icon={Boxes} label="Download inventory report" />
            {isEnabled('discovery') && <Action href="/discovery" icon={Activity} label="Run a discovery scan" />}
            <Action href="/security" icon={ShieldAlert} label="Security overview" />
          </div>
        </Panel>
      </div>
    </div>
  );
}

const TONES = {
  primary: { icon: 'text-primary bg-primary/10', ring: 'hover:border-primary/40', value: '' },
  ok: { icon: 'text-emerald-500 bg-emerald-500/10', ring: 'hover:border-emerald-500/40', value: '' },
  warn: { icon: 'text-amber-500 bg-amber-500/10', ring: 'border-amber-500/30 hover:border-amber-500/50', value: 'text-amber-500' },
  crit: { icon: 'text-red-500 bg-red-500/10', ring: 'border-red-500/30 hover:border-red-500/50', value: 'text-red-500' },
  muted: { icon: 'text-muted-foreground bg-muted', ring: 'hover:border-primary/30', value: '' },
} as const;

function Kpi({ label, value, sub, icon: Icon, tone, loading, onClick }: { label: string; value: number; sub: string; icon: React.ElementType; tone: keyof typeof TONES; loading?: boolean; onClick?: () => void }) {
  const t = TONES[tone];
  return (
    <button onClick={onClick} className={cn('group relative overflow-hidden rounded-2xl border border-border bg-card p-5 text-left transition-all hover:-translate-y-0.5', t.ring)}>
      <span className="pointer-events-none absolute -right-8 -top-8 h-24 w-24 rounded-full bg-primary/10 blur-2xl transition-opacity group-hover:opacity-100" />
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{label}</span>
        <span className={cn('flex h-9 w-9 items-center justify-center rounded-xl', t.icon)}>
          <Icon className="h-[18px] w-[18px]" />
        </span>
      </div>
      {loading ? <div className="mt-3 h-9 w-16 animate-pulse rounded-lg bg-muted" /> : <p className={cn('mt-3 text-3xl font-bold tabular-nums tracking-tight text-foreground', t.value)}>{value.toLocaleString()}</p>}
      <p className="mt-1 truncate text-xs text-muted-foreground">{sub}</p>
    </button>
  );
}

function HealthRing({ pct }: { pct: number }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const color = pct >= 90 ? 'hsl(142 71% 45%)' : pct >= 60 ? 'hsl(38 92% 50%)' : 'hsl(0 84% 60%)';
  return (
    <div className="relative h-36 w-36 shrink-0">
      <svg viewBox="0 0 128 128" className="h-full w-full -rotate-90">
        <circle cx="64" cy="64" r={r} fill="none" stroke="hsl(var(--muted))" strokeWidth="10" />
        <circle
          cx="64"
          cy="64"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={`${(pct / 100) * c} ${c}`}
          style={{ filter: `drop-shadow(0 0 6px ${color})`, transition: 'stroke-dasharray 0.8s ease' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-3xl font-bold tabular-nums text-foreground">{pct}%</span>
        <span className="text-[11px] uppercase tracking-wider text-muted-foreground">online</span>
      </div>
    </div>
  );
}

function Panel({ title, icon: Icon, action, className, children }: { title: string; icon: React.ElementType; action?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <section className={cn('rounded-2xl border border-border bg-card p-5', className)}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Icon className="h-4 w-4 text-primary" /> {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function PanelLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
      {children} <ArrowUpRight className="h-3 w-3" />
    </Link>
  );
}

function Metric({ icon: Icon, label, value, sub }: { icon: React.ElementType; label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border border-border/70 bg-background/30 p-3">
      <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-muted-foreground">
        <Icon className="h-3.5 w-3.5" /> {label}
      </p>
      <p className="mt-1.5 text-xl font-bold tabular-nums text-foreground">{value}</p>
      <p className="truncate text-[11px] text-muted-foreground">{sub}</p>
    </div>
  );
}

function Action({ href, icon: Icon, label }: { href: string; icon: React.ElementType; label: string }) {
  return (
    <Link href={href} className="group flex items-center gap-3 rounded-xl border border-border/70 px-3 py-2.5 text-sm text-foreground transition-all hover:border-primary/40 hover:bg-primary/[0.06]">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Icon className="h-4 w-4" />
      </span>
      {label}
      <ArrowUpRight className="ml-auto h-4 w-4 text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
    </Link>
  );
}

function Empty({ text, ok }: { text: string; ok?: boolean }) {
  return (
    <div className="flex h-32 flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
      {ok && <CheckCircle2 className="h-6 w-6 text-emerald-500" />}
      {text}
    </div>
  );
}
