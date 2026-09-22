'use client';

import { useRouter } from 'next/navigation';
import { useAssetStats, useAssetPowerAction } from '@/hooks/use-assets';
import { useRecentAlerts } from '@/hooks/use-alerts';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { StatusBadge } from '@/components/ui/status-badge';
import { SeverityBadge } from '@/components/ui/severity-badge';
import { LoadingSpinner } from '@/components/ui/loading-spinner';
import { formatDistanceToNow } from 'date-fns';
import {
  PieChart,
  Pie,
  Cell,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import {
  Server,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Bell,
  Activity,
  Zap,
  Power,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';

const STATUS_COLORS: Record<string, string> = {
  ONLINE: '#22c55e',
  OFFLINE: '#94a3b8',
  DEGRADED: '#eab308',
  CRITICAL: '#ef4444',
  MAINTENANCE: '#3b82f6',
  UNKNOWN: '#64748b',
};

interface ActivityItem {
  id: string;
  assetId: string;
  hostname: string;
  action: string;
  performedBy?: string;
  timestamp: string;
}

export default function DashboardPage() {
  const router = useRouter();
  const { data: stats, isLoading: statsLoading } = useAssetStats();
  const { data: alertsData, isLoading: alertsLoading } = useRecentAlerts(8);
  const powerAction = useAssetPowerAction();

  const { data: activityData } = useQuery({
    queryKey: ['recent-activity'],
    queryFn: () => apiGet<{ items: ActivityItem[] }>('/assets/activity', { limit: 8 }),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  const alerts = alertsData?.items ?? [];
  const activity = activityData?.items ?? [];

  const pieData = stats
    ? [
        { name: 'Online', value: stats.online, key: 'ONLINE' },
        { name: 'Offline', value: stats.offline, key: 'OFFLINE' },
        { name: 'Degraded', value: stats.degraded, key: 'DEGRADED' },
        { name: 'Critical', value: stats.critical, key: 'CRITICAL' },
        { name: 'Maintenance', value: stats.maintenance, key: 'MAINTENANCE' },
      ].filter((d) => d.value > 0)
    : [];

  const handlePowerAction = async (assetId: string, action: 'on' | 'off' | 'cycle') => {
    try {
      await powerAction.mutateAsync({ assetId, action });
      toast.success(`Power ${action} command sent`);
    } catch {
      toast.error('Power action failed');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Dashboard</h1>
        <p className="text-sm text-muted-foreground">Infrastructure overview and health status</p>
      </div>

      {/* Stats cards */}
      {statsLoading ? (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-24 rounded-xl border border-border bg-card animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4 lg:grid-cols-5">
          <StatCard
            label="Total Assets"
            value={stats?.total ?? 0}
            icon={Server}
            iconClass="text-blue-500 bg-blue-500/10"
            onClick={() => router.push('/assets')}
          />
          <StatCard
            label="Online"
            value={stats?.online ?? 0}
            icon={CheckCircle2}
            iconClass="text-green-500 bg-green-500/10"
            onClick={() => router.push('/assets?status=ONLINE')}
          />
          <StatCard
            label="Offline"
            value={stats?.offline ?? 0}
            icon={XCircle}
            iconClass="text-slate-500 bg-slate-500/10"
            onClick={() => router.push('/assets?status=OFFLINE')}
          />
          <StatCard
            label="Critical"
            value={stats?.critical ?? 0}
            icon={AlertTriangle}
            iconClass="text-red-500 bg-red-500/10"
            highlight={stats?.critical ? stats.critical > 0 : false}
            onClick={() => router.push('/assets?status=CRITICAL')}
          />
          <StatCard
            label="Active Alerts"
            value={stats?.activeAlerts ?? 0}
            icon={Bell}
            iconClass="text-orange-500 bg-orange-500/10"
            highlight={stats?.activeAlerts ? stats.activeAlerts > 0 : false}
            onClick={() => router.push('/alerts')}
          />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Asset Status Distribution */}
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Asset Status Distribution</h2>
            <Activity className="h-4 w-4 text-muted-foreground" />
          </div>
          {statsLoading ? (
            <div className="flex h-48 items-center justify-center">
              <LoadingSpinner />
            </div>
          ) : pieData.length === 0 ? (
            <div className="flex h-48 items-center justify-center text-muted-foreground text-sm">
              No asset data
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={200}>
              <PieChart>
                <Pie
                  data={pieData}
                  cx="50%"
                  cy="50%"
                  innerRadius={50}
                  outerRadius={75}
                  paddingAngle={2}
                  dataKey="value"
                >
                  {pieData.map((entry) => (
                    <Cell key={entry.key} fill={STATUS_COLORS[entry.key] ?? '#94a3b8'} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    background: 'var(--popover)',
                    border: '1px solid var(--border)',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Legend
                  iconType="circle"
                  iconSize={8}
                  formatter={(value) => <span style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>{value}</span>}
                />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Recent Alerts */}
        <div className="col-span-1 rounded-xl border border-border bg-card p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Recent Alerts</h2>
            <button
              onClick={() => router.push('/alerts')}
              className="text-xs text-primary hover:underline"
            >
              View all
            </button>
          </div>
          {alertsLoading ? (
            <LoadingSpinner />
          ) : alerts.length === 0 ? (
            <div className="flex h-32 items-center justify-center text-sm text-muted-foreground">
              No open alerts
            </div>
          ) : (
            <div className="space-y-2">
              {alerts.map((alert) => (
                <div
                  key={alert.id}
                  className="flex items-start justify-between gap-3 rounded-lg border border-border p-3 hover:bg-accent/50 transition-colors cursor-pointer"
                  onClick={() => router.push('/alerts')}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <SeverityBadge severity={alert.severity} />
                      <span className="truncate text-sm font-medium text-foreground">{alert.ruleName}</span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {alert.assetHostname} &mdash; {alert.message}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatDistanceToNow(new Date(alert.createdAt), { addSuffix: true })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Recent Activity */}
        <div className="col-span-1 rounded-xl border border-border bg-card p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Recent Activity</h2>
            <Activity className="h-4 w-4 text-muted-foreground" />
          </div>
          {activity.length === 0 ? (
            <div className="flex h-32 items-center justify-center text-sm text-muted-foreground">
              No recent activity
            </div>
          ) : (
            <div className="space-y-2">
              {activity.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center gap-3 rounded-lg p-2 hover:bg-accent/50 transition-colors cursor-pointer"
                  onClick={() => router.push(`/assets/${item.assetId}`)}
                >
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted">
                    <Zap className="h-3.5 w-3.5 text-muted-foreground" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-foreground">
                      <span className="font-medium">{item.hostname}</span>
                      {' '}
                      <span className="text-muted-foreground">{item.action}</span>
                    </p>
                    {item.performedBy && (
                      <p className="text-xs text-muted-foreground">by {item.performedBy}</p>
                    )}
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatDistanceToNow(new Date(item.timestamp), { addSuffix: true })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Quick Power Actions */}
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Quick Actions</h2>
            <Power className="h-4 w-4 text-muted-foreground" />
          </div>
          <div className="space-y-2">
            <button
              onClick={() => router.push('/assets')}
              className="flex w-full items-center gap-3 rounded-lg border border-border p-3 text-sm text-foreground hover:bg-accent transition-colors"
            >
              <Server className="h-4 w-4 text-blue-500" />
              <span>Manage Assets</span>
            </button>
            <button
              onClick={() => router.push('/discovery')}
              className="flex w-full items-center gap-3 rounded-lg border border-border p-3 text-sm text-foreground hover:bg-accent transition-colors"
            >
              <RefreshCw className="h-4 w-4 text-green-500" />
              <span>Run Discovery Scan</span>
            </button>
            <button
              onClick={() => router.push('/alerts')}
              className="flex w-full items-center gap-3 rounded-lg border border-border p-3 text-sm text-foreground hover:bg-accent transition-colors"
            >
              <Bell className="h-4 w-4 text-orange-500" />
              <span>View Open Alerts</span>
            </button>
            <button
              onClick={() => router.push('/firmware')}
              className="flex w-full items-center gap-3 rounded-lg border border-border p-3 text-sm text-foreground hover:bg-accent transition-colors"
            >
              <Zap className="h-4 w-4 text-purple-500" />
              <span>Firmware Updates</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface StatCardProps {
  label: string;
  value: number;
  icon: React.ElementType;
  iconClass: string;
  highlight?: boolean;
  onClick?: () => void;
}

function StatCard({ label, value, icon: Icon, iconClass, highlight, onClick }: StatCardProps) {
  return (
    <button
      onClick={onClick}
      className={`flex flex-col gap-3 rounded-xl border p-4 text-left transition-colors hover:bg-accent/50 ${
        highlight ? 'border-red-500/30 bg-red-500/5' : 'border-border bg-card'
      }`}
    >
      <div className={`flex h-9 w-9 items-center justify-center rounded-lg ${iconClass}`}>
        <Icon className="h-4.5 w-4.5" />
      </div>
      <div>
        <p className="text-2xl font-bold text-foreground">{value.toLocaleString()}</p>
        <p className="text-xs text-muted-foreground">{label}</p>
      </div>
    </button>
  );
}
