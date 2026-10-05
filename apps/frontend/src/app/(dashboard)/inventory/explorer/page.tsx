'use client';

import { useDeferredValue, useMemo, useState } from 'react';
import Link from 'next/link';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, Download, Loader2 } from 'lucide-react';
import { InventoryShell, FleetFilterBar, HealthPill } from '@/components/inventory/inventory-shell';
import { downloadReport, gb, ramText, useFleetServers, WARRANTY_LABEL, type FleetFilters, type FleetRow } from '@/hooks/use-fleet';

type SortKey = 'hostname' | 'model' | 'location' | 'cores' | 'ramGiB' | 'storageGB' | 'warranty' | 'health';

const HEALTH_RANK = { Critical: 0, Warning: 1, OK: 2, Unknown: 3 } as const;
const sortValue = (r: FleetRow, k: SortKey): string | number => {
  switch (k) {
    case 'model':
      return `${r.vendor ?? ''} ${r.model ?? ''}`;
    case 'location':
      return `${r.datacenter ?? '~'} ${r.rack ?? '~'} ${(r.rackUnit ?? '').padStart(3, '0')}`;
    case 'warranty':
      return r.warrantyExpiry ?? '9999';
    case 'health':
      return HEALTH_RANK[r.health];
    case 'hostname':
      return r.hostname;
    default:
      return r[k];
  }
};

export default function AssetExplorerPage() {
  const [filters, setFilters] = useState<FleetFilters>({});
  const deferred = useDeferredValue(filters);
  const { data, isLoading, isFetching } = useFleetServers(deferred);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'hostname', desc: false });
  const [exporting, setExporting] = useState<string | null>(null);

  const rows = useMemo(() => {
    const items = [...(data?.items ?? [])];
    items.sort((a, b) => {
      const x = sortValue(a, sort.key);
      const y = sortValue(b, sort.key);
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
      return sort.desc ? -c : c;
    });
    return items;
  }, [data, sort]);

  const exportAs = async (fmt: 'pdf' | 'xlsx' | 'csv') => {
    setExporting(fmt);
    try {
      await downloadReport('servers', fmt, filters);
    } catch {
      toast.error('Could not create the report. Try again.');
    } finally {
      setExporting(null);
    }
  };

  const th = (key: SortKey, label: string, cls = '') => (
    <th className={`px-3 py-2.5 font-medium ${cls}`}>
      <button onClick={() => setSort((s) => ({ key, desc: s.key === key ? !s.desc : false }))} className="inline-flex items-center gap-1 hover:text-foreground">
        {label}
        {sort.key === key && (sort.desc ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />)}
      </button>
    </th>
  );

  return (
    <InventoryShell title="Asset Explorer" subtitle="Filter the fleet by location, vendor, CPU, memory or storage, and export what you see">
      <FleetFilterBar value={filters} onChange={setFilters} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {isLoading ? 'Loading…' : `${rows.length} of ${data?.total ?? 0} servers`}
          {isFetching && !isLoading && <Loader2 className="ml-2 inline h-3.5 w-3.5 animate-spin" />}
        </p>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Export this list</span>
          {(['pdf', 'xlsx', 'csv'] as const).map((f) => (
            <button
              key={f}
              onClick={() => exportAs(f)}
              disabled={!!exporting || !rows.length}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
            >
              {exporting === f ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              {f === 'xlsx' ? 'Excel' : f.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[1100px] text-sm">
          <thead className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              {th('hostname', 'Server')}
              {th('model', 'Vendor / model')}
              {th('location', 'Location')}
              {th('cores', 'CPU')}
              {th('ramGiB', 'Memory')}
              {th('storageGB', 'Storage')}
              <th className="px-3 py-2.5 font-medium">Network</th>
              <th className="px-3 py-2.5 font-medium">Firmware</th>
              {th('warranty', 'Warranty')}
              {th('health', 'Health')}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <Row key={r.id} r={r} />
            ))}
            {!isLoading && rows.length === 0 && (
              <tr>
                <td colSpan={10} className="px-3 py-10 text-center text-muted-foreground">
                  No server matches these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </InventoryShell>
  );
}

const muted = 'text-xs text-muted-foreground';
const NA = <span className="text-muted-foreground">—</span>;

function Row({ r }: { r: FleetRow }) {
  const loc = [r.datacenter, r.rack && `Rack ${r.rack}`, r.rackUnit && `U${r.rackUnit}`].filter(Boolean).join(' · ');
  const driveMix = (['NVMe', 'SSD', 'HDD'] as const)
    .filter((k) => r.drives[k])
    .map((k) => `${r.drives[k]} ${k}`)
    .join(' · ');
  const warrantyCls =
    r.warranty === 'expired' ? 'text-red-600 dark:text-red-400' : r.warranty === 'expiring30' || r.warranty === 'expiring90' ? 'text-amber-600 dark:text-amber-400' : 'text-foreground';
  return (
    <tr className="align-top hover:bg-muted/30">
      <td className="px-3 py-2.5">
        <Link href={`/assets/${r.id}?tab=hardware`} className="font-medium text-foreground hover:text-primary">
          {r.hostname}
        </Link>
        <p className={muted}>{[r.ipAddress, r.serialNumber && `S/N ${r.serialNumber}`].filter(Boolean).join(' · ') || r.bmcAddress}</p>
        {r.assetTag && <p className={muted}>Tag {r.assetTag}</p>}
      </td>
      <td className="px-3 py-2.5">
        <p className="text-foreground">{r.vendor ?? NA}</p>
        <p className={muted}>{r.model}</p>
      </td>
      <td className="px-3 py-2.5">{loc ? <span className="text-foreground">{loc}</span> : NA}</td>
      <td className="px-3 py-2.5">
        {r.hasInventory && r.cores ? (
          <>
            <p className="text-foreground">{r.cpuGeneration ?? r.cpuVendor ?? 'CPU'}</p>
            <p className={muted}>
              {r.sockets} × {r.cores / Math.max(1, r.sockets)} cores · {r.threads} threads
            </p>
            <p className={`${muted} max-w-[16rem] truncate`} title={r.cpuModel ?? undefined}>
              {r.cpuModel}
            </p>
          </>
        ) : (
          NotRead(r)
        )}
      </td>
      <td className="px-3 py-2.5">
        {r.hasInventory && r.ramGiB ? (
          <>
            <p className="font-medium tabular-nums text-foreground">{ramText(r.ramGiB)}</p>
            <p className={muted}>{[r.ramType, r.ramSpeedMTs && `${r.ramSpeedMTs} MT/s`].filter(Boolean).join(' · ')}</p>
            <p className={muted}>
              {r.dimmsPopulated}/{r.dimmSlots} slots used
            </p>
          </>
        ) : (
          NotRead(r)
        )}
      </td>
      <td className="px-3 py-2.5">
        {r.hasInventory && r.driveCount ? (
          <>
            <p className="font-medium tabular-nums text-foreground">{gb(r.storageGB)}</p>
            <p className={muted}>{driveMix || `${r.driveCount} drives`}</p>
            {r.raid.length > 0 && <p className={muted}>{r.raid.join(', ')}</p>}
          </>
        ) : (
          NotRead(r)
        )}
      </td>
      <td className="px-3 py-2.5">{r.hasInventory && r.nicCount ? <span className="text-foreground">{r.nicsUp}/{r.nicCount} up</span> : NotRead(r)}</td>
      <td className="px-3 py-2.5">
        {r.biosVersion || r.bmcFirmware ? (
          <>
            {r.biosVersion && <p className={muted}>BIOS {r.biosVersion}</p>}
            {r.bmcFirmware && <p className={muted}>BMC {r.bmcFirmware}</p>}
          </>
        ) : (
          NotRead(r)
        )}
      </td>
      <td className="px-3 py-2.5">
        {r.warrantyExpiry ? (
          <>
            <p className={warrantyCls}>{WARRANTY_LABEL[r.warranty]}</p>
            <p className={muted}>{format(new Date(r.warrantyExpiry), 'dd MMM yyyy')}</p>
          </>
        ) : (
          NA
        )}
      </td>
      <td className="px-3 py-2.5">
        <HealthPill health={r.health} />
        {r.problems.length > 0 && (
          <p className={`${muted} mt-1 max-w-[14rem] truncate`} title={r.problems.join('\n')}>
            {r.problems[0]}
          </p>
        )}
      </td>
    </tr>
  );
}

const NotRead = (r: FleetRow) => <span className="text-xs text-muted-foreground">{r.hasInventory ? 'Not reported' : 'Not read'}</span>;
