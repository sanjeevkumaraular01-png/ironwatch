'use client';

import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import * as Tabs from '@radix-ui/react-tabs';
import { useAsset, useAssetSensors, useAssetEvents, useAssetFirmware, useAssetMetrics, useAssetPowerAction } from '@/hooks/use-assets';
import { StatusBadge } from '@/components/ui/status-badge';
import { SeverityBadge } from '@/components/ui/severity-badge';
import { AssetTypeIcon } from '@/components/assets/asset-type-icon';
import { PageLoader } from '@/components/ui/loading-spinner';
import { EmptyState } from '@/components/ui/empty-state';
import { formatDistanceToNow, format } from 'date-fns';
import { toast } from 'sonner';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
} from 'recharts';
import {
  ChevronLeft,
  Power,
  RefreshCw,
  Zap,
  Thermometer,
  Wind,
  Cpu,
  Activity,
  FileText,
  HardDrive,
  Key,
  Monitor,
  ArrowUpCircle,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';

const TABS = [
  { value: 'overview', label: 'Overview', icon: Activity },
  { value: 'ipmi', label: 'IPMI', icon: Cpu },
  { value: 'monitoring', label: 'Monitoring', icon: Thermometer },
  { value: 'events', label: 'Events', icon: FileText },
  { value: 'firmware', label: 'Firmware', icon: HardDrive },
  { value: 'credentials', label: 'Credentials', icon: Key },
  { value: 'kvm', label: 'KVM', icon: Monitor },
];

export default function AssetDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState('overview');
  const powerAction = useAssetPowerAction();

  const { data: asset, isLoading } = useAsset(id);

  const handlePower = async (action: 'on' | 'off' | 'cycle' | 'reset') => {
    if (action === 'off' && !confirm('Power off this server?')) return;
    try {
      await powerAction.mutateAsync({ assetId: id, action });
      toast.success(`Power ${action} command sent to ${asset?.hostname}`);
    } catch {
      toast.error('Power action failed');
    }
  };

  if (isLoading) return <PageLoader label="Loading asset..." />;
  if (!asset) return (
    <EmptyState
      icon={AlertCircle}
      title="Asset not found"
      description="The requested asset does not exist or you don't have access."
      action={<button onClick={() => router.back()} className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Go Back</button>}
    />
  );

  return (
    <div className="space-y-5">
      {/* Back navigation */}
      <button
        onClick={() => router.back()}
        className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
      >
        <ChevronLeft className="h-4 w-4" />
        Back to Assets
      </button>

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-muted">
            <AssetTypeIcon type={asset.type} size="lg" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-foreground">{asset.hostname}</h1>
              <StatusBadge status={asset.status} />
            </div>
            <p className="text-sm text-muted-foreground">
              {[asset.vendor, asset.model].filter(Boolean).join(' ') || 'Unknown hardware'} &bull; {asset.ipAddress}
              {asset.datacenter && ` &bull; ${asset.datacenter}`}
            </p>
          </div>
        </div>

        {/* Power actions */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => handlePower('on')}
            disabled={powerAction.isPending}
            className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-accent transition-colors disabled:opacity-60"
          >
            <Power className="h-4 w-4 text-green-500" />
            Power On
          </button>
          <button
            onClick={() => handlePower('off')}
            disabled={powerAction.isPending}
            className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-accent transition-colors disabled:opacity-60"
          >
            <Power className="h-4 w-4 text-red-500" />
            Power Off
          </button>
          <button
            onClick={() => handlePower('cycle')}
            disabled={powerAction.isPending}
            className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-accent transition-colors disabled:opacity-60"
          >
            <RefreshCw className="h-4 w-4 text-yellow-500" />
            Cycle
          </button>
          <button
            onClick={() => handlePower('reset')}
            disabled={powerAction.isPending}
            className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-accent transition-colors disabled:opacity-60"
          >
            <Zap className="h-4 w-4 text-orange-500" />
            Reset
          </button>
        </div>
      </div>

      {/* Tabs */}
      <Tabs.Root value={activeTab} onValueChange={setActiveTab}>
        <Tabs.List className="flex gap-0 rounded-xl border border-border bg-muted p-1 overflow-x-auto">
          {TABS.map(({ value, label, icon: Icon }) => (
            <Tabs.Trigger
              key={value}
              value={value}
              className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm whitespace-nowrap"
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        <Tabs.Content value="overview" className="mt-5">
          <OverviewTab asset={asset} />
        </Tabs.Content>
        <Tabs.Content value="ipmi" className="mt-5">
          <IpmiTab assetId={id} />
        </Tabs.Content>
        <Tabs.Content value="monitoring" className="mt-5">
          <MonitoringTab assetId={id} />
        </Tabs.Content>
        <Tabs.Content value="events" className="mt-5">
          <EventsTab assetId={id} />
        </Tabs.Content>
        <Tabs.Content value="firmware" className="mt-5">
          <FirmwareTab assetId={id} />
        </Tabs.Content>
        <Tabs.Content value="credentials" className="mt-5">
          <CredentialsTab asset={asset} />
        </Tabs.Content>
        <Tabs.Content value="kvm" className="mt-5">
          <KvmTab assetId={id} hostname={asset.hostname} ipmiAddress={asset.ipmiAddress} />
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}

function OverviewTab({ asset }: { asset: ReturnType<typeof useAsset>['data'] }) {
  if (!asset) return null;
  const fields = [
    { label: 'Hostname', value: asset.hostname },
    { label: 'IP Address', value: asset.ipAddress },
    { label: 'IPMI/BMC Address', value: asset.ipmiAddress || '—' },
    { label: 'Type', value: <AssetTypeIcon type={asset.type} showLabel /> },
    { label: 'Status', value: <StatusBadge status={asset.status} /> },
    { label: 'Vendor', value: asset.vendor || '—' },
    { label: 'Model', value: asset.model || '—' },
    { label: 'Serial Number', value: asset.serialNumber || '—' },
    { label: 'Datacenter', value: asset.datacenter || '—' },
    { label: 'Rack', value: asset.rack ? `${asset.rack}${asset.rackUnit ? ` U${asset.rackUnit}` : ''}` : '—' },
    { label: 'Tags', value: asset.tags?.length ? asset.tags.join(', ') : '—' },
    { label: 'Last Seen', value: asset.lastSeen ? formatDistanceToNow(new Date(asset.lastSeen), { addSuffix: true }) : '—' },
    { label: 'Created', value: format(new Date(asset.createdAt), 'PPpp') },
    { label: 'Updated', value: format(new Date(asset.updatedAt), 'PPpp') },
  ];

  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <h2 className="mb-4 text-sm font-semibold text-foreground">Asset Details</h2>
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {fields.map(({ label, value }) => (
          <div key={label} className="rounded-lg bg-muted/40 px-3 py-2.5">
            <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 text-sm text-foreground">{value as React.ReactNode}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function IpmiTab({ assetId }: { assetId: string }) {
  const { data: sensors, isLoading, isError, error } = useAssetSensors(assetId);

  if (isLoading) return <PageLoader />;

  if (isError) {
    const msg = (error as { response?: { data?: { message?: string } } })?.response?.data?.message ?? 'Unable to read IPMI sensors';
    return (
      <div className="rounded-xl border border-border bg-card p-8 text-center">
        <p className="text-sm font-medium text-foreground">IPMI not available for this asset</p>
        <p className="mt-1 text-xs text-muted-foreground">{msg}. Add IPMI credentials under the Credentials tab.</p>
      </div>
    );
  }

  if (!sensors || sensors.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
        No sensor readings returned by the BMC.
      </div>
    );
  }

  const grouped = (sensors ?? []).reduce<Record<string, typeof sensors>>((acc, s) => {
    const cat = s!.name.toLowerCase().includes('temp') ? 'Temperature'
      : s!.name.toLowerCase().includes('fan') ? 'Fan'
      : s!.name.toLowerCase().includes('volt') ? 'Voltage'
      : 'Other';
    if (!acc[cat]) acc[cat] = [];
    acc[cat]!.push(s!);
    return acc;
  }, {});

  return (
    <div className="space-y-5">
      {Object.entries(grouped).map(([category, items]) => (
        <div key={category} className="rounded-xl border border-border bg-card p-5">
          <h3 className="mb-3 text-sm font-semibold text-foreground">{category} Sensors</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className="pb-2 text-left font-medium text-muted-foreground">Sensor</th>
                  <th className="pb-2 text-left font-medium text-muted-foreground">Value</th>
                  <th className="pb-2 text-left font-medium text-muted-foreground">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(items ?? []).map((sensor, i) => (
                  <tr key={i}>
                    <td className="py-2 text-foreground">{sensor!.name}</td>
                    <td className="py-2 font-mono text-foreground">{sensor!.value} {sensor!.unit}</td>
                    <td className="py-2">
                      <span className={`text-xs font-medium ${
                        sensor!.status === 'ok' ? 'text-green-500' :
                        sensor!.status === 'warning' ? 'text-yellow-500' :
                        sensor!.status === 'critical' ? 'text-red-500' : 'text-muted-foreground'
                      }`}>
                        {sensor!.status?.toUpperCase() ?? 'UNKNOWN'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      {(!sensors || sensors.length === 0) && (
        <EmptyState icon={Cpu} title="No sensor data" description="No IPMI sensor data is available for this asset." />
      )}
    </div>
  );
}

function MonitoringTab({ assetId }: { assetId: string }) {
  const { data: tempData } = useAssetMetrics(assetId, 'temperature', 24);
  const { data: fanData } = useAssetMetrics(assetId, 'fan_speed', 24);
  const { data: voltData } = useAssetMetrics(assetId, 'voltage', 24);

  const formatTime = (ts: string) => format(new Date(ts), 'HH:mm');

  return (
    <div className="space-y-5">
      <MetricChart
        title="CPU Temperature (°C)"
        icon={<Thermometer className="h-4 w-4 text-orange-500" />}
        data={(tempData ?? []).map((d) => ({ ...d, time: formatTime(d.timestamp) }))}
        dataKey="value"
        color="#f97316"
        unit="°C"
      />
      <MetricChart
        title="Fan Speed (RPM)"
        icon={<Wind className="h-4 w-4 text-blue-500" />}
        data={(fanData ?? []).map((d) => ({ ...d, time: formatTime(d.timestamp) }))}
        dataKey="value"
        color="#3b82f6"
        unit=" RPM"
      />
      <MetricChart
        title="Voltage (V)"
        icon={<Zap className="h-4 w-4 text-yellow-500" />}
        data={(voltData ?? []).map((d) => ({ ...d, time: formatTime(d.timestamp) }))}
        dataKey="value"
        color="#eab308"
        unit=" V"
      />
    </div>
  );
}

function MetricChart({
  title, icon, data, dataKey, color, unit,
}: {
  title: string;
  icon: React.ReactNode;
  data: Array<{ time: string; value: number }>;
  dataKey: string;
  color: string;
  unit: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <div className="mb-4 flex items-center gap-2">
        {icon}
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      </div>
      {data.length === 0 ? (
        <div className="flex h-32 items-center justify-center text-sm text-muted-foreground">No data available</div>
      ) : (
        <ResponsiveContainer width="100%" height={200}>
          <LineChart data={data} margin={{ top: 5, right: 10, bottom: 5, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
            <XAxis dataKey="time" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} />
            <YAxis tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} unit={unit} />
            <Tooltip
              contentStyle={{ background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: '8px', fontSize: '12px' }}
              formatter={(v: number) => [`${v}${unit}`, title]}
            />
            <Line type="monotone" dataKey={dataKey} stroke={color} dot={false} strokeWidth={2} />
          </LineChart>
        </ResponsiveContainer>
      )}
    </div>
  );
}

function EventsTab({ assetId }: { assetId: string }) {
  const [severityFilter, setSeverityFilter] = useState('');
  const { data: events, isLoading } = useAssetEvents(assetId);

  const filtered = (events ?? []).filter((e) => !severityFilter || e.severity === severityFilter);

  if (isLoading) return <PageLoader />;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <h2 className="text-sm font-semibold text-foreground">Event Log</h2>
        <select
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value)}
          className="ml-auto rounded-lg border border-border bg-background px-3 py-1.5 text-sm text-foreground focus:outline-none"
        >
          <option value="">All Severities</option>
          <option value="INFO">Info</option>
          <option value="WARNING">Warning</option>
          <option value="ERROR">Error</option>
          <option value="CRITICAL">Critical</option>
        </select>
      </div>
      {filtered.length === 0 ? (
        <EmptyState icon={FileText} title="No events" description="No events match the current filter." />
      ) : (
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/40">
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Severity</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Type</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Message</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filtered.map((event) => (
                <tr key={event.id} className="hover:bg-accent/30">
                  <td className="px-4 py-3">
                    <SeverityBadge severity={event.severity as 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL'} />
                  </td>
                  <td className="px-4 py-3 text-foreground">{event.type}</td>
                  <td className="px-4 py-3 text-muted-foreground">{event.message}</td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {format(new Date(event.timestamp), 'MMM d, HH:mm:ss')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function FirmwareTab({ assetId }: { assetId: string }) {
  const { data: firmware, isLoading } = useAssetFirmware(assetId);

  if (isLoading) return <PageLoader />;

  return (
    <div className="space-y-5">
      {firmware?.current && (
        <div className="rounded-xl border border-border bg-card p-5">
          <h3 className="mb-3 text-sm font-semibold text-foreground">Current Firmware</h3>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {Object.entries(firmware.current).map(([component, version]) => (
              <div key={component} className="rounded-lg bg-muted/40 px-3 py-2.5">
                <dt className="text-xs font-medium text-muted-foreground capitalize">{component}</dt>
                <dd className="mt-0.5 font-mono text-sm text-foreground">{version}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      <div className="rounded-xl border border-border bg-card p-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-foreground">Update History</h3>
          <button className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90">
            <ArrowUpCircle className="h-3.5 w-3.5" />
            Upload Firmware
          </button>
        </div>
        {(!firmware?.history || firmware.history.length === 0) ? (
          <div className="text-sm text-muted-foreground py-4 text-center">No update history</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className="pb-2 text-left font-medium text-muted-foreground">Component</th>
                <th className="pb-2 text-left font-medium text-muted-foreground">Version</th>
                <th className="pb-2 text-left font-medium text-muted-foreground">Status</th>
                <th className="pb-2 text-left font-medium text-muted-foreground">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {firmware.history.map((h, i) => (
                <tr key={i}>
                  <td className="py-2 capitalize text-foreground">{h.component}</td>
                  <td className="py-2 font-mono text-foreground">{h.version}</td>
                  <td className="py-2">
                    <span className={`text-xs font-medium ${
                      h.status === 'success' ? 'text-green-500' :
                      h.status === 'failed' ? 'text-red-500' : 'text-yellow-500'
                    }`}>
                      {h.status === 'success' ? '✓ Success' : h.status === 'failed' ? '✗ Failed' : '⟳ ' + h.status}
                    </span>
                  </td>
                  <td className="py-2 text-xs text-muted-foreground">
                    {format(new Date(h.installedAt), 'MMM d, yyyy HH:mm')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function CredentialsTab({ asset }: { asset: ReturnType<typeof useAsset>['data'] }) {
  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <h3 className="mb-3 text-sm font-semibold text-foreground">Stored Credentials</h3>
      <div className="space-y-3">
        {[
          { label: 'IPMI Username', value: asset?.credentials?.ipmiUsername },
          { label: 'SSH Username', value: asset?.credentials?.sshUsername },
          { label: 'Redfish Username', value: asset?.credentials?.redfishUsername },
        ].map(({ label, value }) => (
          <div key={label} className="flex items-center justify-between rounded-lg border border-border px-4 py-3">
            <div>
              <p className="text-sm font-medium text-foreground">{label}</p>
              <p className="text-xs text-muted-foreground">{value || 'Not configured'}</p>
            </div>
            {value ? (
              <CheckCircle2 className="h-4 w-4 text-green-500" />
            ) : (
              <AlertCircle className="h-4 w-4 text-muted-foreground" />
            )}
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Passwords are stored encrypted and never shown in plain text.
      </p>
    </div>
  );
}

function KvmTab({ assetId, hostname, ipmiAddress }: { assetId: string; hostname: string; ipmiAddress?: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <div className="mb-4 flex items-center gap-2">
        <Monitor className="h-5 w-5 text-primary" />
        <h3 className="text-sm font-semibold text-foreground">KVM Console — {hostname}</h3>
      </div>
      {ipmiAddress ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Launch a KVM session to access this server&apos;s console via {ipmiAddress}.
          </p>
          <div className="flex gap-3">
            <a
              href={`/kvm/${assetId}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 transition-opacity"
            >
              <Monitor className="h-4 w-4" />
              Launch KVM Console
            </a>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-lg border border-yellow-500/20 bg-yellow-500/5 p-3">
          <AlertCircle className="h-4 w-4 text-yellow-500" />
          <p className="text-sm text-yellow-600 dark:text-yellow-400">
            No IPMI/BMC address configured for this asset. Add an IPMI address to enable KVM.
          </p>
        </div>
      )}
    </div>
  );
}
