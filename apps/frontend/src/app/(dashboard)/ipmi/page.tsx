'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import {
  Power,
  RotateCcw,
  Thermometer,
  Zap,
  Fan,
  RefreshCw,
  ArrowLeft,
  Monitor,
  MemoryStick,
  FolderOpen,
  Loader2,
  Cpu,
} from 'lucide-react';
import { OpenBmcConsoleButton } from '@/components/servers/open-bmc-console';
import { apiGet, apiPost } from '@/lib/api';
import { useAssetEvents, useAssetSensors } from '@/hooks/use-assets';
import { useFeatures } from '@/hooks/use-features';
import {
  ServerBrowser,
  PaneField,
  PaneHeader,
  THUMBS_KEY,
  bmcAddress,
  readStore,
  statusLabel,
  type BrowserAsset,
  type Thumb,
} from '@/components/servers/server-browser';

interface IpmiStatus {
  powerState: 'on' | 'off' | 'unknown';
  source?: 'ipmi' | 'redfish';
  temperature?: number;
  powerConsumption?: number;
  fanSpeeds?: number[];
  lastUpdated?: string;
  error?: string;
}

interface Sensor {
  name: string;
  value: string;
  unit: string;
  status: string;
}

const POWER_ACTIONS = [
  { action: 'power_on', label: 'Power On', icon: Power, color: 'text-green-500', confirm: false },
  { action: 'power_off', label: 'Power Off', icon: Power, color: 'text-red-500', confirm: true },
  { action: 'power_cycle', label: 'Power Cycle', icon: RotateCcw, color: 'text-yellow-500', confirm: true },
  { action: 'reset', label: 'Reset', icon: RotateCcw, color: 'text-orange-500', confirm: true },
] as const;

function useIpmiStatus(assetId: string | undefined) {
  return useQuery({
    queryKey: ['ipmi-status', assetId],
    queryFn: () => apiGet<IpmiStatus>(`/ipmi/${assetId}/status`),
    enabled: !!assetId,
    refetchInterval: 15_000,
  });
}

function usePowerAction(asset: BrowserAsset | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (action: string) => apiPost<{ pending?: boolean; message?: string }>(`/ipmi/${asset?.id}/power`, { action }),
    onSuccess: (res, action) => {
      qc.invalidateQueries({ queryKey: ['ipmi-status', asset?.id] });
      if (res?.pending) return void toast.info(res.message);
      toast.success(`${POWER_ACTIONS.find((p) => p.action === action)?.label ?? 'Power'} sent to ${asset?.hostname}`);
    },
    // errors are shown by the app-wide handler with the BMC's reason
  });
}

const fansText = (s?: IpmiStatus) => {
  const f = s?.fanSpeeds ?? [];
  if (f.length === 0) return '—';
  return `${Math.round(f.reduce((a, b) => a + b, 0) / f.length)} RPM`;
};

function sensorTone(status: string) {
  const s = status.toLowerCase();
  if (s === 'ok' || s === 'ns') return 'text-green-600 dark:text-green-400';
  if (s.includes('warn') || s === 'nc') return 'text-amber-600 dark:text-amber-400';
  if (s.includes('crit') || s === 'cr' || s === 'nr') return 'text-red-600 dark:text-red-400';
  return 'text-muted-foreground';
}

export default function IpmiPage() {
  const [selected, setSelected] = useState<BrowserAsset | null>(null);
  const [opened, setOpened] = useState<BrowserAsset | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, Thumb>>({});
  useEffect(() => setThumbs(readStore<Record<string, Thumb>>(THUMBS_KEY, {})), []);

  const { data: assetsData, isLoading } = useQuery({
    queryKey: ['ipmi-assets'],
    queryFn: () => apiGet<{ items: BrowserAsset[] }>('/assets', { hasIpmi: true, limit: 100 }),
    staleTime: 30_000,
  });
  const assets = useMemo(() => assetsData?.items ?? [], [assetsData]);

  if (opened) return <ServerIpmiView asset={opened} onBack={() => setOpened(null)} />;

  return (
    <ServerBrowser
      title="IPMI"
      subtitle="Out-of-band power and health for every BMC. Double-click a server to open its full view."
      prefsKey="ironwatch.ipmi.prefs"
      assets={assets}
      isLoading={isLoading}
      emptyTitle="No BMC servers yet"
      emptyDescription="Servers with a BMC address or an IPMI/Redfish credential appear here."
      selected={selected}
      onSelect={setSelected}
      onOpen={(a) => {
        setSelected(a);
        setOpened(a);
      }}
      thumbs={thumbs}
      previewHint="Select a server to see its live sensors."
      actions={
        <button
          onClick={() => selected && setOpened(selected)}
          disabled={!selected}
          className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
        >
          <FolderOpen className="h-3.5 w-3.5" /> Open
        </button>
      }
      renderDetails={(a) => <DetailsPane asset={a} onOpen={() => setOpened(a)} />}
      renderPreview={(a) => <SensorsPane asset={a} />}
    />
  );
}

// ─── Power control, shared by the pane and the full view ────────────────────

function PowerControl({ asset, status, compact }: { asset: BrowserAsset; status?: IpmiStatus; compact?: boolean }) {
  const power = usePowerAction(asset);
  const state = status?.powerState ?? 'unknown';
  return (
    <div className={compact ? 'space-y-3' : 'rounded-xl border border-border bg-card p-5'}>
      {!compact && <h3 className="mb-4 text-sm font-semibold text-foreground">Power control</h3>}
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-sm font-medium text-foreground">
          <span className={`h-2.5 w-2.5 rounded-full ${state === 'on' ? 'bg-green-500' : state === 'off' ? 'bg-red-500' : 'bg-amber-500'}`} />
          Power {state === 'unknown' ? 'unknown' : state.toUpperCase()}
        </span>
        {status?.source && <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase text-muted-foreground">via {status.source}</span>}
      </div>
      {status?.error && <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">{status.error}</p>}
      <div className={`grid gap-2 ${compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'} ${compact ? '' : 'mt-4'}`}>
        {POWER_ACTIONS.map(({ action, label, icon: Icon, color, confirm: ask }) => (
          <button
            key={action}
            onClick={() => {
              if (ask && !confirm(`${label} ${asset.hostname}? This acts on the real server.`)) return;
              power.mutate(action);
            }}
            disabled={power.isPending}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-foreground transition-colors hover:bg-accent disabled:opacity-60"
          >
            {power.isPending && power.variables === action ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icon className={`h-3.5 w-3.5 ${color}`} />}
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Metric({ icon: Icon, label, value, color }: { icon: typeof Power; label: string; value: string; color: string }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <Icon className={`h-3.5 w-3.5 ${color}`} /> {label}
      </p>
      <p className="mt-1 text-base font-semibold tabular-nums text-foreground">{value}</p>
    </div>
  );
}

function QuickLinks({ asset }: { asset: BrowserAsset }) {
  const { isEnabled } = useFeatures();
  const cls = 'flex items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-medium text-foreground hover:bg-accent';
  return (
    <div className="grid grid-cols-2 gap-2">
      <Link href={`/assets/${asset.id}`} className={cls}>
        <MemoryStick className="h-3.5 w-3.5" /> Hardware
      </Link>
      {isEnabled('kvm') && (
        <Link href={`/console?asset=${asset.id}`} className={cls}>
          <Monitor className="h-3.5 w-3.5" /> KVM
        </Link>
      )}
      <OpenBmcConsoleButton assetId={asset.id} className={`${cls} col-span-2 disabled:opacity-60`} label="Open BMC web UI" />
    </div>
  );
}

// ─── Panes ─────────────────────────────────────────────────────────────────

function DetailsPane({ asset, onOpen }: { asset: BrowserAsset; onOpen: () => void }) {
  const { data: status, isLoading } = useIpmiStatus(asset.id);
  return (
    <div className="space-y-4 p-4">
      <PaneHeader asset={asset} icon={Cpu} />
      {isLoading ? (
        <div className="h-24 animate-pulse rounded-lg bg-muted" />
      ) : (
        <>
          <PowerControl asset={asset} status={status} compact />
          <div className="grid grid-cols-3 gap-2">
            <Metric icon={Thermometer} label="Inlet" value={status?.temperature != null ? `${status.temperature}°C` : '—'} color="text-orange-500" />
            <Metric icon={Zap} label="Power" value={status?.powerConsumption != null ? `${status.powerConsumption} W` : '—'} color="text-yellow-500" />
            <Metric icon={Fan} label="Fans" value={fansText(status)} color="text-blue-500" />
          </div>
        </>
      )}
      <dl className="divide-y divide-border rounded-lg border border-border px-3">
        <PaneField label="BMC address" value={bmcAddress(asset)} mono />
        <PaneField label="Vendor / model" value={[asset.vendor, asset.model].filter(Boolean).join(' ') || '—'} />
        <PaneField label="Last seen" value={asset.lastSeenAt ? formatDistanceToNow(new Date(asset.lastSeenAt), { addSuffix: true }) : 'never'} />
      </dl>
      <button onClick={onOpen} className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:opacity-90">
        <FolderOpen className="h-4 w-4" /> Open full view
      </button>
      <QuickLinks asset={asset} />
    </div>
  );
}

function SensorsPane({ asset }: { asset: BrowserAsset }) {
  const { data: sensors, isLoading, isError, dataUpdatedAt } = useAssetSensors(asset.id);
  return (
    <div className="space-y-3 p-4">
      <PaneHeader asset={asset} icon={Thermometer} />
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span className="font-semibold uppercase tracking-wide">Live sensors</span>
        {dataUpdatedAt > 0 && <span>{formatDistanceToNow(new Date(dataUpdatedAt), { addSuffix: true })}</span>}
      </div>
      {isLoading ? (
        <div className="space-y-2">{Array.from({ length: 6 }).map((_, k) => <div key={k} className="h-6 animate-pulse rounded bg-muted" />)}</div>
      ) : isError || !sensors?.length ? (
        <p className="rounded-lg bg-muted/60 px-3 py-3 text-xs text-muted-foreground">
          No sensor readings. The BMC needs a Redfish (or IPMI) credential and must be reachable.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {(sensors as Sensor[]).slice(0, 30).map((s, k) => (
            <li key={`${s.name}-${k}`} className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs">
              <span className="min-w-0 truncate text-foreground" title={s.name}>{s.name}</span>
              <span className={`shrink-0 tabular-nums ${sensorTone(s.status)}`}>{s.value}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ─── Full view (double-click / Open) ────────────────────────────────────────

function ServerIpmiView({ asset, onBack }: { asset: BrowserAsset; onBack: () => void }) {
  const qc = useQueryClient();
  const { data: status } = useIpmiStatus(asset.id);
  const { data: sensors, isLoading: sensorsLoading } = useAssetSensors(asset.id);
  const { data: events } = useAssetEvents(asset.id);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['ipmi-status', asset.id] });
    qc.invalidateQueries({ queryKey: ['asset-sensors', asset.id] });
    qc.invalidateQueries({ queryKey: ['asset-events', asset.id] });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <button onClick={onBack} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-accent">
            <ArrowLeft className="h-3.5 w-3.5" /> Servers
          </button>
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold text-foreground">{asset.hostname}</h1>
            <p className="truncate text-sm text-muted-foreground">
              {[asset.vendor, asset.model].filter(Boolean).join(' ') || 'Server'} · <span className="font-mono">{bmcAddress(asset)}</span> · {statusLabel(asset.status)}
            </p>
          </div>
        </div>
        <button onClick={refresh} className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-accent">
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>

      <PowerControl asset={asset} status={status} />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Metric icon={Thermometer} label="Inlet temperature" value={status?.temperature != null ? `${status.temperature}°C` : '—'} color="text-orange-500" />
        <Metric icon={Zap} label="Power draw" value={status?.powerConsumption != null ? `${status.powerConsumption} W` : '—'} color="text-yellow-500" />
        <Metric icon={Fan} label="Average fan speed" value={fansText(status)} color="text-blue-500" />
        <Metric icon={Fan} label="Fans reporting" value={String(status?.fanSpeeds?.length ?? 0)} color="text-blue-500" />
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <section className="rounded-xl border border-border bg-card xl:col-span-2">
          <h2 className="border-b border-border px-5 py-3 text-sm font-semibold text-foreground">Sensors</h2>
          {sensorsLoading ? (
            <div className="space-y-2 p-5">{Array.from({ length: 6 }).map((_, k) => <div key={k} className="h-6 animate-pulse rounded bg-muted" />)}</div>
          ) : !sensors?.length ? (
            <p className="px-5 py-8 text-center text-sm text-muted-foreground">No sensor readings. Check the server&apos;s credential and network access.</p>
          ) : (
            <div className="max-h-[28rem] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-card">
                  <tr className="border-b border-border text-left text-xs text-muted-foreground">
                    <th className="px-5 py-2 font-medium">Sensor</th>
                    <th className="px-3 py-2 font-medium">Reading</th>
                    <th className="px-5 py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {(sensors as Sensor[]).map((s, k) => (
                    <tr key={`${s.name}-${k}`}>
                      <td className="px-5 py-2 text-foreground">{s.name}</td>
                      <td className="px-3 py-2 tabular-nums text-foreground">{s.value}</td>
                      <td className={`px-5 py-2 text-xs ${sensorTone(s.status)}`}>{s.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div className="space-y-5">
          <section className="rounded-xl border border-border bg-card p-4">
            <h2 className="mb-3 text-sm font-semibold text-foreground">Go to</h2>
            <QuickLinks asset={asset} />
          </section>
          <section className="rounded-xl border border-border bg-card">
            <h2 className="border-b border-border px-4 py-3 text-sm font-semibold text-foreground">Recent events</h2>
            {!events?.length ? (
              <p className="px-4 py-6 text-center text-xs text-muted-foreground">No events recorded yet.</p>
            ) : (
              <ul className="max-h-80 divide-y divide-border overflow-y-auto">
                {events.slice(0, 15).map((e) => (
                  <li key={e.id} className="px-4 py-2 text-xs">
                    <p className="text-foreground">{e.message}</p>
                    <p className="mt-0.5 text-muted-foreground">
                      {e.severity.toLowerCase()} · {formatDistanceToNow(new Date(e.timestamp), { addSuffix: true })}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
