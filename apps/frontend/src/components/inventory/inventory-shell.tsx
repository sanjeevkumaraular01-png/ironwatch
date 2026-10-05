'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import { Loader2, RefreshCw } from 'lucide-react';
import { useFleetFilterOptions, useFleetSummary, useSyncAll, type FleetFilters, type Health } from '@/hooks/use-fleet';

const TABS = [
  { href: '/inventory', label: 'Overview' },
  { href: '/inventory/explorer', label: 'Asset Explorer' },
  { href: '/inventory/reports', label: 'Report Center' },
  { href: '/inventory/capacity', label: 'Capacity Planning' },
];

/** Page header shared by the inventory pages: title, sync state, "Sync all" and the section tabs. */
export function InventoryShell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const { data } = useFleetSummary();
  const sync = useSyncAll();
  const running = data?.sync.running;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{title}</h1>
          <p className="text-sm text-muted-foreground">{subtitle}</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-muted-foreground">
            {running
              ? `Reading BMCs… ${data?.sync.done}/${data?.sync.total}`
              : data?.lastInventoryAt
                ? `Last read ${formatDistanceToNow(new Date(data.lastInventoryAt), { addSuffix: true })}`
                : 'Not read yet'}
          </span>
          <button
            onClick={() =>
              sync.mutate(undefined, {
                onSuccess: (s) => toast.success(s.total ? `Reading ${s.total} server${s.total === 1 ? '' : 's'} from their BMCs` : 'No server has a Redfish credential yet'),
              })
            }
            disabled={running || sync.isPending}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
          >
            {running || sync.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            Sync all
          </button>
        </div>
      </div>
      <nav className="flex gap-1 overflow-x-auto border-b border-border" aria-label="Inventory sections">
        {TABS.map((t) => {
          const active = pathname === t.href;
          return (
            <Link
              key={t.href}
              href={t.href}
              className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors ${active ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
      {children}
    </div>
  );
}

const selectCls = 'rounded-lg border border-border bg-background px-2.5 py-2 text-sm text-foreground focus:border-primary focus:outline-none';

/** Filters shared by the explorer and the report center. */
export function FleetFilterBar({ value, onChange }: { value: FleetFilters; onChange: (f: FleetFilters) => void }) {
  const { data: opts } = useFleetFilterOptions();
  const set = <K extends keyof FleetFilters>(k: K, v: FleetFilters[K]) => onChange({ ...value, [k]: v || undefined });
  const select = (id: string, k: 'datacenter' | 'rack' | 'vendor' | 'model' | 'cpu', label: string, items: string[] = []) => (
    <select id={id} value={(value[k] as string) ?? ''} onChange={(e) => set(k, e.target.value)} className={selectCls} aria-label={label}>
      <option value="">{label}: all</option>
      {items.map((i) => (
        <option key={i} value={i}>
          {i}
        </option>
      ))}
    </select>
  );
  const active = Object.values(value).some((v) => v !== undefined && v !== '');
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input id="fleet-search" value={value.search ?? ''} onChange={(e) => set('search', e.target.value)} placeholder="Search name, IP, serial, asset tag…" className={`${selectCls} w-64`} />
      {select('fleet-dc', 'datacenter', 'Data center', opts?.datacenters)}
      {select('fleet-rack', 'rack', 'Rack', opts?.racks)}
      {select('fleet-vendor', 'vendor', 'Vendor', opts?.vendors)}
      {select('fleet-model', 'model', 'Model', opts?.models)}
      {select('fleet-cpu', 'cpu', 'CPU', opts?.cpus)}
      <select
        id="fleet-ram"
        value={value.ramMinGiB !== undefined ? `${value.ramMinGiB}-${value.ramMaxGiB ?? ''}` : ''}
        onChange={(e) => {
          const [min, max] = e.target.value.split('-');
          onChange({ ...value, ramMinGiB: min ? Number(min) : undefined, ramMaxGiB: max ? Number(max) : undefined });
        }}
        className={selectCls}
        aria-label="RAM size"
      >
        <option value="">RAM: all</option>
        <option value="0-128">≤ 128 GB</option>
        <option value="129-512">129–512 GB</option>
        <option value="513-1024">513 GB – 1 TB</option>
        <option value="1025-">&gt; 1 TB</option>
      </select>
      <select id="fleet-storage" value={value.storageType ?? ''} onChange={(e) => set('storageType', e.target.value as FleetFilters['storageType'])} className={selectCls} aria-label="Storage type">
        <option value="">Storage: all</option>
        <option value="NVMe">Has NVMe</option>
        <option value="SSD">Has SSD</option>
        <option value="HDD">Has HDD</option>
      </select>
      <select id="fleet-health" value={value.health ?? ''} onChange={(e) => set('health', e.target.value as Health)} className={selectCls} aria-label="Health">
        <option value="">Health: all</option>
        <option value="Critical">Critical</option>
        <option value="Warning">Warning</option>
        <option value="OK">OK</option>
        <option value="Unknown">Not read yet</option>
      </select>
      {active && (
        <button onClick={() => onChange({})} className="rounded-lg px-2.5 py-2 text-sm text-muted-foreground hover:text-foreground">
          Clear
        </button>
      )}
    </div>
  );
}

export function HealthPill({ health }: { health: Health }) {
  const cls =
    health === 'Critical'
      ? 'bg-red-500/10 text-red-600 dark:text-red-400'
      : health === 'Warning'
        ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
        : health === 'OK'
          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
          : 'bg-muted text-muted-foreground';
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${cls}`}>{health === 'Unknown' ? 'Not read' : health}</span>;
}
