'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import * as Tabs from '@radix-ui/react-tabs';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { OpenBmcConsoleButton } from '@/components/servers/open-bmc-console';
import { apiGet, apiPost, apiDelete, apiPatch } from '@/lib/api';
import { useAgents, suggestAgent, isIpv4 } from '@/hooks/use-agents';
import { useFeatures } from '@/hooks/use-features';
import { HardwareInventory } from '@/components/assets/hardware-inventory';
import { ClientAccessCard } from '@/components/assets/client-access-card';
import { ConsoleShareCard } from '@/components/assets/console-share-card';
import { ConsoleRecordings } from '@/components/assets/console-recordings';
import { CustomerField, DatacenterField, RackField, TagsField, EditableField, TypeField, WarrantyText, addressCheck, isHostOrIp } from '@/components/assets/asset-location-fields';
import { useAsset, useAssetSensors, useAssetEvents, useAssetSel, useAssetFirmware, useAssetMetrics, useAssetPowerAction, type SelEntry } from '@/hooks/use-assets';
import { StatusBadge } from '@/components/ui/status-badge';
import { ServerIdField, SuspensionField } from '@/components/assets/suspension-field';
import { AssetIps } from '@/components/assets/asset-ips';
import { SwitchConnections, SwitchPorts } from '@/components/assets/switch-ports';
import { AssetMaintenance } from '@/components/maintenance/maintenance-badge';
import { DeviceConnections, InventoryStatusField } from '@/components/assets/device-connections';
import { BladesPanel, ChassisField, CustomFieldsPanel } from '@/components/assets/device-extras';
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
  Plus,
  Trash2,
  Loader2,
  PlugZap,
  MemoryStick,
  Network,
} from 'lucide-react';

const TABS = [
  { value: 'overview', label: 'Overview', icon: Activity },
  { value: 'ports', label: 'Ports', icon: Network, only: 'SWITCH' as const },
  { value: 'hardware', label: 'Hardware', icon: MemoryStick, notFor: 'SWITCH' as const },
  { value: 'ipmi', label: 'IPMI', icon: Cpu, feature: 'ipmi' as const, notFor: 'SWITCH' as const },
  { value: 'monitoring', label: 'Monitoring', icon: Thermometer },
  { value: 'events', label: 'Events', icon: FileText },
  { value: 'firmware', label: 'Firmware', icon: HardDrive, feature: 'firmware' as const, notFor: 'SWITCH' as const },
  { value: 'credentials', label: 'Credentials', icon: Key },
  { value: 'kvm', label: 'Console', icon: Monitor, feature: 'kvm' as const, notFor: 'SWITCH' as const },
];

export default function AssetDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState('overview');
  // Links such as /assets/:id?tab=hardware open that tab
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get('tab');
    if (tab && TABS.some((t) => t.value === tab)) setActiveTab(tab);
  }, []);
  const powerAction = useAssetPowerAction();
  const { isEnabled } = useFeatures();

  const { data: asset, isLoading } = useAsset(id);

  // Power control needs a saved BMC login (Redfish, or IPMI where ipmitool exists)
  const savedCreds = (asset as { credentials?: unknown } | undefined)?.credentials;
  const canPower =
    Array.isArray(savedCreds) &&
    savedCreds.some((c: { type?: string }) => c.type === 'REDFISH' || c.type === 'IPMI');

  const handlePower = async (action: 'on' | 'off' | 'cycle' | 'reset') => {
    if (action === 'off' && !confirm('Power off this server?')) return;
    try {
      const res = await powerAction.mutateAsync({ assetId: id, action });
      // A slow BMC: the confirmation arrives later as a live notice
      if (res?.pending) {
        toast.info(res.message);
        // If the live answer does not arrive (phone asleep, connection dropped), ask the BMC itself a bit later
        setTimeout(() => {
          apiGet<{ powerState?: string }>(`/ipmi/${id}/status`, { fresh: 1 })
            .then((s) => {
              if (s.powerState && s.powerState !== 'unknown') toast.success(`${asset?.hostname ?? 'Server'}: power is now ${s.powerState.toUpperCase()}`);
            })
            .catch(() => undefined);
        }, 40_000);
        return;
      }
      toast.success(/already/i.test(res?.message ?? '') ? res.message : `Power ${action} command sent to ${asset?.hostname}`);
    } catch {
      // The app-wide mutation handler already shows the server's reason; a second toast only repeats it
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
      <div className="relative overflow-hidden rounded-2xl border border-border bg-card p-5">
        <span className="pointer-events-none absolute -left-16 -top-24 h-56 w-56 rounded-full bg-primary/15 blur-3xl" />
      <div className="relative flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-primary/30 bg-primary/10 glow">
            <AssetTypeIcon type={asset.type} size="lg" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold tracking-tight text-foreground">{asset.hostname}</h1>
              <StatusBadge status={asset.status} />
              <AssetMaintenance assetId={asset.id} hostname={asset.hostname} />
              {(asset as { suspendedAt?: string | null }).suspendedAt && (
                <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-300">Suspended</span>
              )}
            </div>
            <p className="text-sm text-muted-foreground">
              {(asset.vendor && asset.model?.toLowerCase().startsWith(asset.vendor.toLowerCase()) ? asset.model : [asset.vendor, asset.model].filter(Boolean).join(' ')) || 'Unknown hardware'} &bull; {asset.ipAddress}
              {asset.datacenter && ` • ${asset.datacenter}`}
            </p>
          </div>
        </div>

        {/* Power actions (servers only; switches have no BMC) */}
        {asset.type !== 'SWITCH' && (
        <div className="flex w-full flex-col gap-1.5 sm:w-auto sm:items-end">
        {/* Phones: a 2×2 grid of big buttons; wider screens: one row */}
        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
          <button
            onClick={() => handlePower('on')}
            disabled={powerAction.isPending || !canPower}
            title={canPower ? undefined : "Add a Redfish or IPMI credential first"}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-border bg-background/40 px-3 py-2.5 text-sm sm:py-2 font-medium text-foreground transition-all hover:border-primary/40 hover:bg-accent disabled:opacity-50"
          >
            <Power className="h-4 w-4 text-green-500" />
            Power On
          </button>
          <button
            onClick={() => handlePower('off')}
            disabled={powerAction.isPending || !canPower}
            title={canPower ? undefined : "Add a Redfish or IPMI credential first"}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-border bg-background/40 px-3 py-2.5 text-sm sm:py-2 font-medium text-foreground transition-all hover:border-primary/40 hover:bg-accent disabled:opacity-50"
          >
            <Power className="h-4 w-4 text-red-500" />
            Power Off
          </button>
          <button
            onClick={() => handlePower('cycle')}
            disabled={powerAction.isPending || !canPower}
            title={canPower ? undefined : "Add a Redfish or IPMI credential first"}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-border bg-background/40 px-3 py-2.5 text-sm sm:py-2 font-medium text-foreground transition-all hover:border-primary/40 hover:bg-accent disabled:opacity-50"
          >
            <RefreshCw className="h-4 w-4 text-yellow-500" />
            Cycle
          </button>
          <button
            onClick={() => handlePower('reset')}
            disabled={powerAction.isPending || !canPower}
            title={canPower ? undefined : "Add a Redfish or IPMI credential first"}
            className="flex items-center justify-center gap-1.5 rounded-xl border border-border bg-background/40 px-3 py-2.5 text-sm sm:py-2 font-medium text-foreground transition-all hover:border-primary/40 hover:bg-accent disabled:opacity-50"
          >
            <Zap className="h-4 w-4 text-orange-500" />
            Reset
          </button>
        </div>
        {!canPower && (
          <p className="text-xs text-muted-foreground">
            Power control needs this server&apos;s BMC login.{' '}
            <button onClick={() => setActiveTab('credentials')} className="font-medium text-primary hover:underline">
              Add a credential
            </button>
          </p>
        )}
        </div>
        )}
      </div>
        {/* Quick facts */}
        <dl className="relative mt-5 grid grid-cols-2 gap-3 border-t border-border/70 pt-4 sm:grid-cols-3 lg:grid-cols-6">
          {[
            ['BMC', asset.ipmiAddress || '—'],
            ['Host IP', asset.ipAddress || '—'],
            ['Serial', asset.serialNumber || '—'],
            ['Location', [asset.datacenter, asset.rack && `Rack ${asset.rack}`, asset.rackUnit && `U${asset.rackUnit}`].filter(Boolean).join(' · ') || '—'],
            ['Reached via', (asset as { agent?: { name?: string } | null }).agent?.name ?? 'Direct'],
            ['Last seen', asset.lastSeenAt ? formatDistanceToNow(new Date(asset.lastSeenAt), { addSuffix: true }) : 'never'],
          ].map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{k}</dt>
              <dd className="mt-1 truncate font-mono text-[13px] text-foreground" title={String(v)}>
                {v}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {/* Tabs */}
      <Tabs.Root value={activeTab} onValueChange={setActiveTab}>
        <Tabs.List className="flex gap-0 rounded-xl border border-border bg-muted p-1 overflow-x-auto">
          {TABS.filter((t) => (!('feature' in t) || !t.feature || isEnabled(t.feature)) && (!('only' in t) || t.only === asset.type) && (!('notFor' in t) || t.notFor !== asset.type)).map(({ value, label, icon: Icon }) => (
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
        <Tabs.Content value="ports" className="mt-5">
          <SwitchPorts assetId={id} onAddCredential={() => setActiveTab('credentials')} />
        </Tabs.Content>
        <Tabs.Content value="hardware" className="mt-5">
          <HardwareInventory
            assetId={id}
            hasRedfish={Array.isArray(savedCreds) && savedCreds.some((c: { type?: string }) => c.type === 'REDFISH')}
            onAddCredential={() => setActiveTab('credentials')}
          />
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
          <div className="space-y-5">
            <ConsoleTab assetId={id} hostname={asset.hostname} ipmiAddress={asset.ipmiAddress} />
            {asset.ipmiAddress && (
              <ConsoleShareCard
                assetId={id}
                hasLogin={Array.isArray(savedCreds) && savedCreds.some((c: { type?: string; username?: string | null }) => c.type === 'VNC' || ((c.type === 'REDFISH' || c.type === 'IPMI') && !!c.username))}
                onAddLogin={() => setActiveTab('credentials')}
              />
            )}
            {asset.ipmiAddress && <ClientAccessCard assetId={id} bmcAddress={asset.ipmiAddress} />}
            {asset.ipmiAddress && <ConsoleRecordings assetId={id} />}
          </div>
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}

/** Direct or through a DC agent; changeable in place. */
function ReachedVia({ assetId, agentId, bmc }: { assetId: string; agentId: string | null; bmc?: string }) {
  const qc = useQueryClient();
  const { data: agents } = useAgents();
  const save = useMutation({
    mutationFn: (next: string) => apiPatch(`/assets/${assetId}`, { agentId: next }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['assets'] });
      qc.invalidateQueries({ queryKey: ['agents'] });
      qc.invalidateQueries({ queryKey: ['asset', assetId] });
      toast.success('Connection path saved');
    },
  });
  const current = agents?.find((a) => a.id === agentId);
  const suggested = !agentId ? suggestAgent(agents, bmc) : undefined;
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        {agentId && <span className={`h-2 w-2 shrink-0 rounded-full ${current?.online ? 'bg-emerald-500' : 'bg-muted-foreground/40'}`} aria-label={current?.online ? 'Agent online' : 'Agent offline'} />}
        <select
          id="asset-reached-via"
          value={agentId ?? ''}
          disabled={save.isPending}
          onChange={(e) => save.mutate(e.target.value)}
          className="w-full rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground"
        >
          <option value="">Directly from IronWatch</option>
          {agents?.map((a) => (
            <option key={a.id} value={a.id}>
              DC agent: {a.name}
              {a.online ? '' : ' (offline)'}
            </option>
          ))}
        </select>
      </div>
      {suggested && (
        <button type="button" onClick={() => save.mutate(suggested.id)} className="text-xs text-primary hover:underline">
          Use {suggested.name} ({bmc} is in its networks)
        </button>
      )}
    </div>
  );
}

function OverviewTab({ asset }:{ asset: ReturnType<typeof useAsset>['data'] }) {
  if (!asset) return null;
  const fields = [
    { label: 'Hostname', value: <EditableField assetId={asset.id} field="hostname" label="Hostname" value={asset.hostname} maxLength={255} required /> },
    { label: 'IP Address', value: <EditableField assetId={asset.id} field="ipAddress" label="IP address" value={asset.ipAddress} placeholder="10.12.14.40" mono validate={addressCheck} /> },
    { label: 'IPMI/BMC Address', value: <EditableField assetId={asset.id} field="ipmiAddress" label="BMC address" value={asset.ipmiAddress} placeholder="iLO / iDRAC IP" mono validate={addressCheck} /> },
    { label: 'Recorded IPs', value: <AssetIps assetId={asset.id} /> },
    ...(asset.type === 'SWITCH' ? [] : [{ label: 'Connections', value: <DeviceConnections assetId={asset.id} /> }]),
    ...(() => {
      // Saved by the Add device wizard
      const m = asset as { metadata?: { network?: { additionalIps?: string[]; fqdn?: string; gateway?: string; netmask?: string } }; osType?: string | null };
      const n = m.metadata?.network;
      const parts = [n?.fqdn, n?.gateway && `gw ${n.gateway}`, n?.netmask, n?.additionalIps?.length && `+ ${n.additionalIps.join(', ')}`, m.osType].filter(Boolean);
      return parts.length ? [{ label: 'Network / OS', value: <span className="font-mono text-xs">{parts.join(' · ')}</span> }] : [];
    })(),
    { label: 'Inventory status', value: <InventoryStatusField assetId={asset.id} value={(asset as { inventoryStatus?: string | null }).inventoryStatus} /> },
    { label: 'Reached via', value: <ReachedVia assetId={asset.id} agentId={asset.agentId ?? null} bmc={asset.ipmiAddress || asset.ipAddress} /> },
    { label: 'Type', value: <TypeField assetId={asset.id} value={asset.type}><AssetTypeIcon type={asset.type} showLabel /></TypeField> },
    { label: 'Status', value: <StatusBadge status={asset.status} /> },
    { label: 'Vendor', value: <EditableField assetId={asset.id} field="vendor" label="Vendor" value={asset.vendor} placeholder="HPE, Dell, NVIDIA..." /> },
    { label: 'Model', value: <EditableField assetId={asset.id} field="model" label="Model" value={asset.model} maxLength={150} /> },
    { label: 'Serial Number', value: <EditableField assetId={asset.id} field="serialNumber" label="Serial number" value={asset.serialNumber} mono /> },
    { label: 'Datacenter', value: <DatacenterField assetId={asset.id} value={asset.datacenter} /> },
    { label: 'Rack', value: <RackField assetId={asset.id} rack={asset.rack} rackUnit={asset.rackUnit} /> },
    { label: 'Tags', value: <TagsField assetId={asset.id} tags={asset.tags} /> },
    { label: 'Customer', value: <CustomerField assetId={asset.id} customerId={(asset as { customerId?: string | null }).customerId} /> },
    ...(asset.type !== 'BLADE_CHASSIS' ? [{ label: 'Chassis', value: <ChassisField assetId={asset.id} parent={(asset as { parent?: { id: string; hostname: string | null } | null }).parent} slot={(asset as { slot?: string | null }).slot} /> }] : []),
    { label: 'Billing', value: <SuspensionField assetId={asset.id} hasCustomer={!!(asset as { customerId?: string | null }).customerId} suspendedAt={(asset as { suspendedAt?: string | null }).suspendedAt} reason={(asset as { suspendReason?: string | null }).suspendReason} /> },
    { label: 'IronWatch ID', value: <ServerIdField id={asset.id} /> },
    { label: 'Height', value: <EditableField assetId={asset.id} field="heightU" label="Height (U)" inputType="number" value={asset.heightU != null ? String(asset.heightU) : ''} placeholder="2" display={asset.heightU ? `${asset.heightU}U` : undefined} validate={(v) => (/^\d+$/.test(v) && +v >= 1 && +v <= 60 ? null : 'Whole number from 1 to 60')} /> },
    { label: 'Asset Tag', value: <EditableField assetId={asset.id} field="assetTag" label="Asset tag" value={asset.assetTag} placeholder="WEB-000123" maxLength={64} mono /> },
    { label: 'Purchase Date', value: <EditableField assetId={asset.id} field="purchaseDate" label="Purchase date" inputType="date" value={asset.purchaseDate?.slice(0, 10)} /> },
    { label: 'Warranty Expiry', value: <EditableField assetId={asset.id} field="warrantyExpiry" label="Warranty expiry" inputType="date" value={asset.warrantyExpiry?.slice(0, 10)} display={asset.warrantyExpiry ? <WarrantyText date={asset.warrantyExpiry} /> : undefined} /> },
    { label: 'Last Seen', value: (asset.lastSeenAt ?? asset.lastSeen) ? formatDistanceToNow(new Date((asset.lastSeenAt ?? asset.lastSeen) as string), { addSuffix: true }) : '—' },
    { label: 'Created', value: format(new Date(asset.createdAt), 'PPpp') },
    { label: 'Updated', value: format(new Date(asset.updatedAt), 'PPpp') },
  ];

  const extra = asset as { children?: Array<{ id: string; hostname: string | null; status: string; slot: string | null; vendor: string | null; model: string | null }>; customFields?: Record<string, unknown> };
  return (
    <div className="space-y-4">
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
    {asset.type === 'BLADE_CHASSIS' && <BladesPanel chassis={{ id: asset.id, vendor: asset.vendor, model: asset.model, children: extra.children }} />}
    <CustomFieldsPanel assetId={asset.id} assetType={asset.type} values={extra.customFields} />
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
  const qc = useQueryClient();
  const { data: tempData } = useAssetMetrics(assetId, 'temperature', 24);
  const { data: fanData } = useAssetMetrics(assetId, 'fan_speed', 24);
  const { data: voltData } = useAssetMetrics(assetId, 'voltage', 24);

  const collect = useMutation({
    mutationFn: () => apiPost(`/monitoring/assets/${assetId}/collect`, {}),
    onSuccess: () => {
      toast.success('Collection queued — readings appear in a few seconds');
      setTimeout(() => {
        qc.invalidateQueries({ queryKey: ['asset-metrics', assetId] });
        qc.invalidateQueries({ queryKey: ['asset', assetId] });
      }, 8000);
    },
    onError: () => toast.error('Could not queue collection'),
  });

  const formatTime = (ts: string) => format(new Date(ts), 'HH:mm');
  const hasAny = (tempData?.length ?? 0) + (fanData?.length ?? 0) + (voltData?.length ?? 0) > 0;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between rounded-xl border border-border bg-card px-4 py-3">
        <p className="text-xs text-muted-foreground">
          {hasAny
            ? 'Readings are collected automatically every 5 minutes via Redfish or IPMI.'
            : 'No readings yet — add Redfish or IPMI credentials, then collect. Automatic collection runs every 5 minutes.'}
        </p>
        <button
          onClick={() => collect.mutate()}
          disabled={collect.isPending}
          className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50"
        >
          {collect.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          Collect now
        </button>
      </div>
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

/** SEL severity from Redfish (OK/Warning/Critical) or IPMI (no severity: by description). */
function selSeverity(e: SelEntry): 'INFO' | 'WARNING' | 'CRITICAL' {
  const s = (e.severity ?? '').toLowerCase();
  if (s === 'critical') return 'CRITICAL';
  if (s === 'warning') return 'WARNING';
  if (!e.severity && /fail|critical|error|lost|non-recoverable/i.test(e.eventDescription)) return 'CRITICAL';
  return 'INFO';
}

function SelSection({ assetId }: { assetId: string }) {
  const { data: sel, isLoading, isError, error, refetch, isFetching } = useAssetSel(assetId);
  const message = (error as { response?: { data?: { message?: string } } } | null)?.response?.data?.message;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <h2 className="text-sm font-semibold text-foreground">Hardware event log (SEL)</h2>
        <span className="text-xs text-muted-foreground">read from the BMC</span>
        <button
          onClick={() => refetch()}
          disabled={isFetching}
          className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>
      {isLoading ? (
        <div className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">Reading the event log from the BMC…</div>
      ) : isError ? (
        <div className="rounded-xl border border-border bg-card p-6 text-center">
          <p className="text-sm font-medium text-foreground">Could not read the BMC event log</p>
          <p className="mt-1 text-xs text-muted-foreground">{message ?? 'Add a Redfish or IPMI credential under the Credentials tab.'}</p>
        </div>
      ) : !sel?.length ? (
        <div className="rounded-xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">The BMC event log is empty.</div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/40">
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Severity</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Type</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Event</th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {sel.map((e) => (
                <tr key={`${e.id}-${e.timestamp}`} className="hover:bg-accent/30">
                  <td className="px-4 py-3">
                    <SeverityBadge severity={selSeverity(e)} />
                  </td>
                  <td className="px-4 py-3 text-foreground">{e.sensorType || e.sensorName || '—'}</td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {e.eventDescription}
                    {e.eventDirection && <span className="ml-1 text-xs">({e.eventDirection})</span>}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">
                    {e.timestamp && !Number.isNaN(Date.parse(e.timestamp)) ? format(new Date(e.timestamp), 'MMM d, HH:mm:ss') : e.timestamp}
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

function EventsTab({ assetId }: { assetId: string }) {
  const [severityFilter, setSeverityFilter] = useState('');
  const { data: events, isLoading } = useAssetEvents(assetId);

  const filtered = (events ?? []).filter((e) => !severityFilter || e.severity === severityFilter);

  if (isLoading) return <PageLoader />;

  return (
    <div className="space-y-8">
      <SelSection assetId={assetId} />
      <div className="space-y-4">
      <div className="flex items-center gap-3">
        <h2 className="text-sm font-semibold text-foreground">IronWatch events</h2>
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

interface StoredCredential {
  id: string;
  type: 'IPMI' | 'REDFISH' | 'SSH' | 'SNMP_V2C' | 'SNMP_V3' | 'VMWARE' | 'PROXMOX' | 'API_KEY' | 'VNC' | 'EAPI';
  username?: string | null;
  port?: number | null;
  isDefault: boolean;
  createdAt: string;
}

const CREDENTIAL_TYPES: Array<{ value: StoredCredential['type']; label: string; defaultPort: number; hint: string }> = [
  { value: 'REDFISH', label: 'Redfish (recommended)', defaultPort: 443, hint: 'BMC HTTPS API — iDRAC, iLO, XClarity, OpenBMC, Supermicro X11+' },
  { value: 'IPMI', label: 'IPMI', defaultPort: 623, hint: 'ipmitool over LAN — needs ipmitool on the Webyne IronWatch host (Linux/Docker)' },
  { value: 'SSH', label: 'SSH', defaultPort: 22, hint: 'Host OS access' },
  { value: 'SNMP_V2C', label: 'SNMP v2c', defaultPort: 161, hint: 'Community string goes in the password field' },
  { value: 'VMWARE', label: 'VMware / vCenter', defaultPort: 443, hint: 'Used by the VMware page for this host' },
  { value: 'EAPI', label: 'Arista eAPI (switch)', defaultPort: 443, hint: 'Switch login for eAPI over HTTPS. A read-only user is enough: username ironwatch role network-operator, plus "management api http-commands / no shutdown" on the switch.' },
  { value: 'VNC', label: 'VNC (KVM console)', defaultPort: 5901, hint: "The BMC's VNC server password (Dell iDRAC: iDRAC Settings → Services → VNC Server, port 5901). IronWatch enters it for customers who open a console link. No username needed." },
];

function CredentialsTab({ asset }: { asset: ReturnType<typeof useAsset>['data'] }) {
  const assetId = asset?.id ?? '';
  const qc = useQueryClient();
  const [type, setType] = useState<StoredCredential['type']>(asset?.type === 'SWITCH' ? 'EAPI' : 'REDFISH');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [port, setPort] = useState<number>(443);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const { data: creds, isLoading } = useQuery({
    queryKey: ['asset-credentials', assetId],
    queryFn: () => apiGet<StoredCredential[]>(`/assets/${assetId}/credentials`),
    enabled: !!assetId,
  });

  const add = useMutation({
    mutationFn: () =>
      apiPost(`/assets/${assetId}/credentials`, {
        type,
        username: username || undefined,
        password: password || undefined,
        port,
        isDefault: true,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['asset-credentials', assetId] });
      qc.invalidateQueries({ queryKey: ['asset', assetId] });
      setUsername('');
      setPassword('');
      toast.success('Credential saved (encrypted)');
    },
    onError: (err: unknown) => {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error(msg || 'Failed to save credential');
    },
  });

  const remove = useMutation({
    mutationFn: (credId: string) => apiDelete(`/assets/${assetId}/credentials/${credId}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['asset-credentials', assetId] });
      qc.invalidateQueries({ queryKey: ['asset', assetId] });
      toast.success('Credential removed');
    },
    onError: () => toast.error('Failed to remove credential'),
  });

  const test = useMutation({
    mutationFn: async (credType: StoredCredential['type']) => {
      if (credType === 'REDFISH') {
        const sys = await apiGet<{ Model?: string; Manufacturer?: string; PowerState?: string; SerialNumber?: string }>(`/redfish/${assetId}/system`);
        return `Redfish OK — ${[sys.Manufacturer, sys.Model].filter(Boolean).join(' ') || 'system reachable'}, power ${sys.PowerState ?? 'unknown'}`;
      }
      const st = await apiGet<{ powerState: string; source?: string; error?: string }>(`/ipmi/${assetId}/status`, { fresh: 1 });
      if (st.powerState === 'unknown') throw new Error(st.error || 'BMC did not answer');
      return `${(st.source ?? 'ipmi').toUpperCase()} OK — power ${st.powerState}`;
    },
    onSuccess: (text) => setTestResult({ ok: true, text }),
    onError: (err: unknown) => {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message ?? (err as Error)?.message;
      setTestResult({ ok: false, text: msg || 'Connection test failed' });
    },
  });

  const selected = CREDENTIAL_TYPES.find((t) => t.value === type)!;
  const inputCls = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';

  // Without a BMC address there is nothing to test; a device named by its IP ("10.12.14.153") starts with that
  const address = asset?.ipmiAddress || asset?.ipAddress || '';
  const [bmcDraft, setBmcDraft] = useState(asset?.hostname && isIpv4(asset.hostname.trim()) ? asset.hostname.trim() : '');
  const saveAddress = useMutation({
    mutationFn: () => apiPatch(`/assets/${assetId}`, { ipmiAddress: bmcDraft.trim() }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['asset', assetId] });
      qc.invalidateQueries({ queryKey: ['assets'] });
      toast.success('BMC address saved');
    },
    onError: (err: unknown) => {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error(msg || 'Could not save the address');
    },
  });

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-border bg-card p-5">
        <h3 className="mb-1 text-sm font-semibold text-foreground">Stored Credentials</h3>
        <p className="mb-4 text-xs text-muted-foreground">
          Used for monitoring, power control, sensors, firmware and virtual media. Passwords are encrypted at rest and never shown again.
        </p>
        {!address && (
          <form
            onSubmit={(e) => { e.preventDefault(); if (isHostOrIp(bmcDraft.trim())) saveAddress.mutate(); }}
            className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3"
          >
            <p className="text-sm font-medium text-foreground">This device has no BMC address yet</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Tests, monitoring, power control and the console need the BMC (iDRAC / iLO / IPMI) IP. A private address is reached through the DC agent of that network automatically.
            </p>
            <div className="mt-2 flex gap-2">
              <input
                value={bmcDraft}
                onChange={(e) => setBmcDraft(e.target.value)}
                placeholder="10.12.14.96"
                aria-label="BMC address"
                className={`${inputCls} font-mono`}
              />
              <button
                type="submit"
                disabled={!isHostOrIp(bmcDraft.trim()) || saveAddress.isPending}
                className="flex shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {saveAddress.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save address'}
              </button>
            </div>
          </form>
        )}
        {isLoading ? (
          <PageLoader />
        ) : !creds || creds.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            No credentials yet — this asset can only be pinged. Add Redfish (preferred) or IPMI below.
          </div>
        ) : (
          <div className="space-y-2">
            {creds.map((c) => (
              <div key={c.id} className="flex items-center justify-between rounded-lg border border-border px-4 py-3">
                <div className="flex items-center gap-3">
                  <CheckCircle2 className="h-4 w-4 text-green-500" />
                  <div>
                    <p className="text-sm font-medium text-foreground">
                      {CREDENTIAL_TYPES.find((t) => t.value === c.type)?.label ?? c.type}
                      {c.isDefault && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase text-muted-foreground">default</span>}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {c.username || '—'} · port {c.port ?? CREDENTIAL_TYPES.find((t) => t.value === c.type)?.defaultPort ?? '—'} · added {format(new Date(c.createdAt), 'MMM d, yyyy')}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {(c.type === 'REDFISH' || c.type === 'IPMI') && (
                    <button
                      onClick={() => { setTestResult(null); test.mutate(c.type); }}
                      disabled={test.isPending || !address}
                      title={address ? undefined : 'Set the BMC address first'}
                      className="flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs text-foreground hover:bg-accent disabled:opacity-50"
                    >
                      {test.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <PlugZap className="h-3 w-3" />}
                      Test
                    </button>
                  )}
                  <button
                    onClick={() => { if (confirm('Remove this credential?')) remove.mutate(c.id); }}
                    className="rounded-md p-1.5 text-muted-foreground hover:bg-red-500/10 hover:text-red-500"
                    title="Remove"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        {testResult && (
          <p className={`mt-3 rounded-lg px-3 py-2 text-xs ${testResult.ok ? 'bg-green-500/10 text-green-600 dark:text-green-400' : 'bg-red-500/10 text-red-500'}`}>
            {testResult.text}
          </p>
        )}
      </div>

      <div className="rounded-xl border border-border bg-card p-5">
        <h3 className="mb-4 text-sm font-semibold text-foreground">Add Credential</h3>
        <form
          onSubmit={(e) => { e.preventDefault(); add.mutate(); }}
          className="grid gap-4 sm:grid-cols-2"
        >
          <label className="space-y-1.5 sm:col-span-2">
            <span className="text-sm font-medium text-foreground">Type</span>
            <select
              value={type}
              onChange={(e) => {
                const next = e.target.value as StoredCredential['type'];
                setType(next);
                setPort(CREDENTIAL_TYPES.find((t) => t.value === next)?.defaultPort ?? 443);
              }}
              className={inputCls}
            >
              {CREDENTIAL_TYPES.map((t) => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
            <span className="block text-xs text-muted-foreground">{selected.hint}</span>
          </label>
          {type !== 'VNC' && (
            <label className="space-y-1.5">
              <span className="text-sm font-medium text-foreground">{type === 'SNMP_V2C' ? 'Community (optional label)' : 'Username'}</span>
              <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder={type === 'REDFISH' ? 'root / Administrator / ADMIN' : 'admin'} className={inputCls} autoComplete="off" />
            </label>
          )}
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-foreground">{type === 'SNMP_V2C' ? 'Community string' : 'Password'}</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} autoComplete="new-password" />
          </label>
          <label className="space-y-1.5">
            <span className="text-sm font-medium text-foreground">Port</span>
            <input type="number" value={port} onChange={(e) => setPort(Number(e.target.value) || selected.defaultPort)} className={inputCls} />
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={add.isPending || (!password && type !== 'SSH')}
              className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
            >
              {add.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Save credential
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ConsoleTab({ assetId, hostname, ipmiAddress }: { assetId: string; hostname: string; ipmiAddress?: string }) {
  const { isEnabled } = useFeatures();
  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <div className="mb-4 flex items-center gap-2">
        <Monitor className="h-5 w-5 text-primary" />
        <h3 className="text-sm font-semibold text-foreground">Console — {hostname}</h3>
      </div>
      {ipmiAddress ? (
        <div className="space-y-3">
          <a
            href={`/console/${assetId}`}
            target="_blank"
            rel="noopener"
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-3 text-base font-semibold text-primary-foreground hover:opacity-90 transition-opacity sm:w-auto sm:px-6"
          >
            <Monitor className="h-5 w-5" />
            Open console
          </a>
          <p className="text-sm text-muted-foreground">
            The server&apos;s screen, keyboard and mouse open full page. IronWatch signs in to the BMC ({ipmiAddress}) with the login saved under Credentials and
            starts its console: Dell iDRAC over VNC, other brands (HPE, Supermicro, Lenovo, Gigabyte / AMI) through the BMC&apos;s own HTML5 viewer. Nobody types
            the BMC password.
          </p>
          {isEnabled('bmcWebConsole') && (
            <OpenBmcConsoleButton assetId={assetId} className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-60" label="Open the full BMC web page instead" />
          )}
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-lg border border-yellow-500/20 bg-yellow-500/5 p-3">
          <AlertCircle className="h-4 w-4 text-yellow-500" />
          <p className="text-sm text-yellow-600 dark:text-yellow-400">No BMC address is set for this server. Add one on the Overview tab to open its console.</p>
        </div>
      )}
    </div>
  );
}
