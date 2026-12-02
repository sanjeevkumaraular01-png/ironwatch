'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { PageLoader } from '@/components/ui/loading-spinner';
import { EmptyState } from '@/components/ui/empty-state';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Activity, Server, Wifi, WifiOff, AlertTriangle, Cpu, MemoryStick, Zap, Thermometer, Fan } from 'lucide-react';

/**
 * The fleet as the BMCs report it. A BMC does not see the operating system, so power draw, inlet and
 * CPU temperature, fans and flagged sensors are what it knows; CPU / memory use appears only for
 * Proxmox nodes and vSphere hosts, where an API gives it.
 */
interface AssetRow {
  id: string;
  hostname: string | null;
  ipAddress: string | null;
  status: string;
  powerState: string | null;
  powerWatts: number | null;
  inletTempC: number | null;
  cpuTempC: number | null;
  fans: { total: number; stopped: number } | null;
  problem: 'critical' | 'warning' | null;
  cpu: number | null;
  memory: number | null;
  lastReadingAt: string | null;
}

interface DashboardMetrics {
  totalAssets: number;
  onlineAssets: number;
  offlineAssets: number;
  activeAlerts: number;
  power: { totalWatts: number; servers: number };
  hottestInlet: { assetId: string; hostname: string | null; tempC: number } | null;
  avgInletTempC: number | null;
  sensorProblems: { critical: number; warning: number };
  notReporting: number;
  windowMinutes: number;
  avgCpuPercent: number | null;
  avgMemoryPercent: number | null;
  assets: AssetRow[];
}

const EMPTY: DashboardMetrics = {
  totalAssets: 0, onlineAssets: 0, offlineAssets: 0, activeAlerts: 0,
  power: { totalWatts: 0, servers: 0 }, hottestInlet: null, avgInletTempC: null,
  sensorProblems: { critical: 0, warning: 0 }, notReporting: 0, windowMinutes: 15,
  avgCpuPercent: null, avgMemoryPercent: null, assets: [],
};

const watts = (w: number) => (w >= 10_000 ? `${(w / 1000).toFixed(1)} kW` : w >= 1000 ? `${(w / 1000).toFixed(2)} kW` : `${Math.round(w)} W`);
const name = (a: Pick<AssetRow, 'hostname' | 'ipAddress' | 'id'>) => a.hostname ?? a.ipAddress ?? a.id;

// Same limits as the Sensors page and the backend's `problem()`
const inletColor = (c: number) => (c >= 40 ? 'text-red-500' : c >= 32 ? 'text-yellow-500' : 'text-foreground');
const cpuTempColor = (c: number) => (c >= 95 ? 'text-red-500' : c >= 85 ? 'text-yellow-500' : 'text-foreground');

export default function MonitoringPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['monitoring-dashboard'],
    queryFn: () => apiGet<DashboardMetrics>('/monitoring/dashboard'),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  if (isLoading) return <PageLoader label="Loading monitoring data..." />;

  const m = data ?? EMPTY;
  const assets = m.assets;
  const hasUsage = assets.some((a) => a.cpu != null || a.memory != null);
  const byPower = assets.filter((a) => a.powerWatts != null).sort((x, y) => y.powerWatts! - x.powerWatts!).slice(0, 30);

  const tiles: Array<{ label: string; value: string | number; sub?: string; icon: typeof Server; color: string }> = [
    { label: 'Total Assets', value: m.totalAssets, icon: Server, color: 'text-foreground' },
    { label: 'Online', value: m.onlineAssets, icon: Wifi, color: 'text-green-500' },
    { label: 'Offline', value: m.offlineAssets, icon: WifiOff, color: 'text-red-500' },
    { label: 'Active Alerts', value: m.activeAlerts, icon: AlertTriangle, color: 'text-yellow-500' },
    {
      label: 'Power draw',
      value: m.power.servers > 0 ? watts(m.power.totalWatts) : '—',
      sub: m.power.servers > 0 ? `${m.power.servers} of ${m.totalAssets} servers report it` : 'no BMC reports a power meter',
      icon: Zap,
      color: 'text-amber-500',
    },
    {
      label: 'Hottest inlet',
      value: m.hottestInlet ? `${m.hottestInlet.tempC.toFixed(0)} °C` : '—',
      sub: m.hottestInlet ? `${m.hottestInlet.hostname ?? m.hottestInlet.assetId}${m.avgInletTempC != null ? ` · avg ${m.avgInletTempC.toFixed(1)} °C` : ''}` : 'no inlet sensor read',
      icon: Thermometer,
      color: m.hottestInlet ? inletColor(m.hottestInlet.tempC) : 'text-blue-500',
    },
  ];
  if (hasUsage) {
    tiles.push(
      { label: 'Avg CPU', value: m.avgCpuPercent != null ? `${m.avgCpuPercent.toFixed(1)}%` : '—', sub: 'Proxmox / vSphere only', icon: Cpu, color: 'text-blue-500' },
      { label: 'Avg Memory', value: m.avgMemoryPercent != null ? `${m.avgMemoryPercent.toFixed(1)}%` : '—', sub: 'Proxmox / vSphere only', icon: MemoryStick, color: 'text-purple-500' },
    );
  }

  const problems = m.sensorProblems.critical + m.sensorProblems.warning;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Monitoring</h1>
        <p className="text-sm text-muted-foreground">
          What the BMCs reported in the last {m.windowMinutes} minutes: power draw, inlet and CPU temperature, fans and the sensors they flag.
          A BMC does not see the operating system, so CPU and memory use is only known for Proxmox nodes and vSphere hosts.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {tiles.map(({ label, value, sub, icon: Icon, color }) => (
          <div key={label} className="rounded-xl border border-border bg-card p-4">
            <div className="mb-2 flex items-center gap-2">
              <Icon className={`h-4 w-4 ${color}`} />
              <span className="text-xs text-muted-foreground">{label}</span>
            </div>
            <p className="text-2xl font-bold text-foreground">{value}</p>
            {sub && <p className="mt-1 truncate text-[11px] text-muted-foreground" title={sub}>{sub}</p>}
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-border bg-card p-5">
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">Asset Health Overview</h2>
          </div>
          <span className="text-xs text-muted-foreground">
            {problems > 0 ? `${m.sensorProblems.critical} critical · ${m.sensorProblems.warning} warning` : 'no sensor flagged'}
            {m.notReporting > 0 && ` · ${m.notReporting} not reporting`}
          </span>
        </div>
        {assets.length === 0 ? (
          <EmptyState icon={Activity} title="No monitoring data" description="No assets are reporting metrics." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="pb-3 font-medium">Asset</th>
                  <th className="pb-3 font-medium">Status</th>
                  <th className="pb-3 font-medium">Power</th>
                  <th className="pb-3 font-medium">Inlet</th>
                  <th className="pb-3 font-medium">CPU temp</th>
                  <th className="pb-3 font-medium">Fans</th>
                  <th className="pb-3 font-medium">Sensors</th>
                  {hasUsage && <th className="pb-3 font-medium">CPU use</th>}
                  {hasUsage && <th className="pb-3 font-medium">Memory use</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {assets.map((a) => (
                  <tr key={a.id} className="hover:bg-accent/30">
                    <td className="py-3 font-medium text-foreground">
                      <Link href={`/assets/${a.id}`} className="hover:underline">{name(a)}</Link>
                      {a.hostname && a.ipAddress && <span className="ml-2 font-mono text-xs text-muted-foreground">{a.ipAddress}</span>}
                    </td>
                    <td className="py-3"><StatusPill status={a.status} /></td>
                    <td className="whitespace-nowrap py-3">
                      <div className="flex items-center gap-2">
                        {a.powerState && (
                          <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                            a.powerState === 'ON' ? 'bg-green-500/10 text-green-600' : a.powerState === 'OFF' ? 'bg-muted text-muted-foreground' : 'bg-yellow-500/10 text-yellow-600'
                          }`}>{a.powerState}</span>
                        )}
                        {a.powerWatts != null ? <span className="font-mono">{watts(a.powerWatts)}</span> : !a.powerState && <Dash />}
                      </div>
                    </td>
                    <td className="whitespace-nowrap py-3 font-mono">{a.inletTempC != null ? <span className={inletColor(a.inletTempC)}>{a.inletTempC.toFixed(0)} °C</span> : <Dash />}</td>
                    <td className="whitespace-nowrap py-3 font-mono">{a.cpuTempC != null ? <span className={cpuTempColor(a.cpuTempC)}>{a.cpuTempC.toFixed(0)} °C</span> : <Dash />}</td>
                    <td className="whitespace-nowrap py-3">
                      {a.fans ? (
                        a.fans.stopped > 0
                          ? <span className="inline-flex items-center gap-1 text-red-500"><Fan className="h-3.5 w-3.5" />{a.fans.stopped} of {a.fans.total} stopped</span>
                          : <span className="inline-flex items-center gap-1 text-muted-foreground"><Fan className="h-3.5 w-3.5" />{a.fans.total} ok</span>
                      ) : <Dash />}
                    </td>
                    <td className="py-3">
                      {a.problem === 'critical' ? <Pill tone="red">CRITICAL</Pill>
                        : a.problem === 'warning' ? <Pill tone="yellow">WARNING</Pill>
                        : a.lastReadingAt ? <Pill tone="green">OK</Pill>
                        : <span className="text-xs text-muted-foreground">no readings</span>}
                    </td>
                    {hasUsage && <td className="py-3">{a.cpu != null ? <MetricBar value={a.cpu} unit="%" warningAt={70} criticalAt={90} /> : <Dash />}</td>}
                    {hasUsage && <td className="py-3">{a.memory != null ? <MetricBar value={a.memory} unit="%" warningAt={80} criticalAt={95} /> : <Dash />}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {byPower.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="mb-4 flex items-center gap-2">
            <Zap className="h-4 w-4 text-amber-500" />
            <h2 className="text-sm font-semibold text-foreground">Power draw by server</h2>
            {assets.filter((a) => a.powerWatts != null).length > byPower.length && (
              <span className="text-xs text-muted-foreground">top {byPower.length}</span>
            )}
          </div>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={byPower.map((a) => ({ name: name(a), watts: a.powerWatts }))} margin={{ top: 5, right: 10, bottom: 5, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="name" tick={{ fontSize: 10, fill: 'var(--muted-foreground)' }} interval={0} angle={-35} textAnchor="end" height={70} />
              <YAxis tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} unit=" W" />
              <Tooltip
                contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: '8px', fontSize: '12px' }}
                formatter={(v: number) => [watts(v), 'Power']}
              />
              <Bar dataKey="watts" fill="#f59e0b" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {hasUsage && (
        <div className="grid gap-6 lg:grid-cols-2">
          <UsageChart title="CPU use by node" icon={Cpu} color="#3b82f6" rows={assets.filter((a) => a.cpu != null).map((a) => ({ name: name(a), value: a.cpu! }))} />
          <UsageChart title="Memory use by node" icon={MemoryStick} color="#a855f7" rows={assets.filter((a) => a.memory != null).map((a) => ({ name: name(a), value: a.memory! }))} />
        </div>
      )}
    </div>
  );
}

const Dash = () => <span className="text-muted-foreground">—</span>;

function Pill({ tone, children }: { tone: 'red' | 'yellow' | 'green'; children: React.ReactNode }) {
  const cls = tone === 'red' ? 'bg-red-500/10 text-red-500' : tone === 'yellow' ? 'bg-yellow-500/10 text-yellow-600' : 'bg-green-500/10 text-green-600';
  return <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${cls}`}>{children}</span>;
}

function StatusPill({ status }: { status: string }) {
  const on = status === 'ONLINE';
  const off = status === 'OFFLINE';
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
      on ? 'bg-green-500/10 text-green-500' : off ? 'bg-red-500/10 text-red-500' : 'bg-muted text-muted-foreground'
    }`}>
      <span className={`h-1.5 w-1.5 rounded-full ${on ? 'bg-green-500' : off ? 'bg-red-500' : 'bg-muted-foreground'}`} />
      {status}
    </span>
  );
}

function UsageChart({ title, icon: Icon, color, rows }: { title: string; icon: typeof Cpu; color: string; rows: Array<{ name: string; value: number }> }) {
  if (rows.length === 0) return null;
  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <div className="mb-4 flex items-center gap-2">
        <Icon className="h-4 w-4" style={{ color }} />
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      </div>
      <ResponsiveContainer width="100%" height={200}>
        <BarChart data={rows} margin={{ top: 5, right: 10, bottom: 5, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
          <XAxis dataKey="name" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} />
          <YAxis tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} unit="%" domain={[0, 100]} />
          <Tooltip
            contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: '8px', fontSize: '12px' }}
            formatter={(v: number) => [`${v.toFixed(1)}%`, title]}
          />
          <Bar dataKey="value" fill={color} radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function MetricBar({ value, unit, warningAt, criticalAt }: { value: number; unit: string; warningAt: number; criticalAt: number }) {
  const pct = Math.min(100, value);
  const color = value >= criticalAt ? '#ef4444' : value >= warningAt ? '#eab308' : '#22c55e';
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, background: color }} />
      </div>
      <span className="font-mono text-sm" style={{ color }}>{value.toFixed(1)}{unit}</span>
    </div>
  );
}
