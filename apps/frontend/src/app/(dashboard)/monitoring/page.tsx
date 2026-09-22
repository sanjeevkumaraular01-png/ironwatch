'use client';

import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { PageLoader } from '@/components/ui/loading-spinner';
import { EmptyState } from '@/components/ui/empty-state';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { Activity, Server, Wifi, WifiOff, AlertTriangle, Cpu, MemoryStick } from 'lucide-react';

interface DashboardMetrics {
  totalAssets: number;
  onlineAssets: number;
  offlineAssets: number;
  avgCpuPercent: number | null;
  avgMemoryPercent: number | null;
  activeAlerts: number;
  assets: Array<{
    id: string;
    hostname: string | null;
    status: string;
    cpu: number | null;
    memory: number | null;
  }>;
}

export default function MonitoringPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['monitoring-dashboard'],
    queryFn: () => apiGet<DashboardMetrics>('/monitoring/dashboard'),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  if (isLoading) return <PageLoader label="Loading monitoring data..." />;

  const metrics = data ?? { totalAssets: 0, onlineAssets: 0, offlineAssets: 0, avgCpuPercent: null, avgMemoryPercent: null, activeAlerts: 0, assets: [] };
  const assets = metrics.assets;

  const summaryTiles = [
    { label: 'Total Assets', value: metrics.totalAssets, icon: Server, color: 'text-foreground' },
    { label: 'Online', value: metrics.onlineAssets, icon: Wifi, color: 'text-green-500' },
    { label: 'Offline', value: metrics.offlineAssets, icon: WifiOff, color: 'text-red-500' },
    { label: 'Active Alerts', value: metrics.activeAlerts, icon: AlertTriangle, color: 'text-yellow-500' },
    { label: 'Avg CPU', value: metrics.avgCpuPercent != null ? `${metrics.avgCpuPercent.toFixed(1)}%` : '—', icon: Cpu, color: 'text-blue-500' },
    { label: 'Avg Memory', value: metrics.avgMemoryPercent != null ? `${metrics.avgMemoryPercent.toFixed(1)}%` : '—', icon: MemoryStick, color: 'text-purple-500' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Monitoring</h1>
        <p className="text-sm text-muted-foreground">Infrastructure health and performance metrics</p>
      </div>

      {/* Summary tiles */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {summaryTiles.map(({ label, value, icon: Icon, color }) => (
          <div key={label} className="rounded-xl border border-border bg-card p-4">
            <div className="mb-2 flex items-center gap-2">
              <Icon className={`h-4 w-4 ${color}`} />
              <span className="text-xs text-muted-foreground">{label}</span>
            </div>
            <p className="text-2xl font-bold text-foreground">{value}</p>
          </div>
        ))}
      </div>

      {/* Per-asset table */}
      <div className="rounded-xl border border-border bg-card p-5">
        <div className="mb-4 flex items-center gap-2">
          <Server className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-semibold text-foreground">Asset Health Overview</h2>
        </div>
        {assets.length === 0 ? (
          <EmptyState icon={Activity} title="No monitoring data" description="No assets are reporting metrics." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="pb-3 text-left font-medium text-muted-foreground">Asset</th>
                  <th className="pb-3 text-left font-medium text-muted-foreground">Status</th>
                  <th className="pb-3 text-left font-medium text-muted-foreground">CPU Usage</th>
                  <th className="pb-3 text-left font-medium text-muted-foreground">Memory Usage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {assets.map((asset) => (
                  <tr key={asset.id} className="hover:bg-accent/30">
                    <td className="py-3 font-medium text-foreground">{asset.hostname ?? asset.id}</td>
                    <td className="py-3">
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        asset.status === 'ONLINE' ? 'bg-green-500/10 text-green-500' :
                        asset.status === 'OFFLINE' ? 'bg-red-500/10 text-red-500' :
                        'bg-muted text-muted-foreground'
                      }`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${
                          asset.status === 'ONLINE' ? 'bg-green-500' :
                          asset.status === 'OFFLINE' ? 'bg-red-500' : 'bg-muted-foreground'
                        }`} />
                        {asset.status}
                      </span>
                    </td>
                    <td className="py-3">
                      {asset.cpu != null ? (
                        <MetricBar value={asset.cpu} unit="%" warningAt={70} criticalAt={90} />
                      ) : <span className="text-muted-foreground">—</span>}
                    </td>
                    <td className="py-3">
                      {asset.memory != null ? (
                        <MetricBar value={asset.memory} unit="%" warningAt={80} criticalAt={95} />
                      ) : <span className="text-muted-foreground">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* CPU chart */}
      {assets.some((a) => a.cpu != null) && (
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="mb-4 flex items-center gap-2">
            <Cpu className="h-4 w-4 text-blue-500" />
            <h2 className="text-sm font-semibold text-foreground">CPU Usage by Asset</h2>
          </div>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={assets.filter((a) => a.cpu != null)} margin={{ top: 5, right: 10, bottom: 5, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="hostname" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} />
              <YAxis tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} unit="%" domain={[0, 100]} />
              <Tooltip
                contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: '8px', fontSize: '12px' }}
                formatter={(v: number) => [`${v.toFixed(1)}%`, 'CPU']}
              />
              <Bar dataKey="cpu" fill="#3b82f6" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Memory chart */}
      {assets.some((a) => a.memory != null) && (
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="mb-4 flex items-center gap-2">
            <MemoryStick className="h-4 w-4 text-purple-500" />
            <h2 className="text-sm font-semibold text-foreground">Memory Usage by Asset</h2>
          </div>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={assets.filter((a) => a.memory != null)} margin={{ top: 5, right: 10, bottom: 5, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="hostname" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} />
              <YAxis tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} unit="%" domain={[0, 100]} />
              <Tooltip
                contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: '8px', fontSize: '12px' }}
                formatter={(v: number) => [`${v.toFixed(1)}%`, 'Memory']}
              />
              <Bar dataKey="memory" fill="#a855f7" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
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
