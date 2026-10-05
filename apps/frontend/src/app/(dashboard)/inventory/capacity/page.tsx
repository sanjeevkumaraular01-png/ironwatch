'use client';

import Link from 'next/link';
import { InventoryShell } from '@/components/inventory/inventory-shell';
import { ramText, useCapacity, type Capacity } from '@/hooks/use-fleet';

export default function CapacityPlanningPage() {
  const { data, isLoading } = useCapacity();
  return (
    <InventoryShell title="Capacity Planning" subtitle="Room left for memory, storage and rack space, and where the fleet is heading">
      {isLoading || !data ? (
        <div className="grid gap-5 lg:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-56 animate-pulse rounded-xl border border-border bg-card" />
          ))}
        </div>
      ) : (
        <CapacityView c={data} />
      )}
    </InventoryShell>
  );
}

function CapacityView({ c }: { c: Capacity }) {
  const { memory: m, storage: s, racks, forecast: f } = c;
  const storageTotal = s.inVolumesTB + s.unassignedTB;
  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Memory headroom" sub="If every empty DIMM slot were filled with that server's largest DIMM">
          <div className="grid grid-cols-3 gap-4">
            <Figure label="Installed" value={ramText(m.installedGiB)} />
            <Figure label="Empty slots" value={`${m.emptySlots}`} sub={`of ${m.dimmSlots}`} />
            <Figure label="Can still add" value={ramText(m.expandableGiB)} accent />
          </div>
          {m.perServer.length > 0 ? (
            <div className="mt-4 max-h-64 overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1.5 font-medium">Server</th>
                    <th className="py-1.5 text-right font-medium">Now</th>
                    <th className="py-1.5 text-right font-medium">Empty slots</th>
                    <th className="py-1.5 text-right font-medium">Max</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {m.perServer.slice(0, 50).map((p) => (
                    <tr key={p.id}>
                      <td className="py-1.5">
                        <Link href={`/assets/${p.id}?tab=hardware`} className="text-foreground hover:text-primary">
                          {p.hostname}
                        </Link>
                      </td>
                      <td className="py-1.5 text-right tabular-nums text-muted-foreground">{ramText(p.installedGiB)}</td>
                      <td className="py-1.5 text-right tabular-nums text-muted-foreground">
                        {p.emptySlots} × {p.dimmGiB} GB
                      </td>
                      <td className="py-1.5 text-right font-medium tabular-nums text-foreground">{ramText(p.maxGiB)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-4 text-sm text-muted-foreground">{m.dimmSlots ? 'Every DIMM slot is already in use.' : 'Read the servers’ inventory to see DIMM slots.'}</p>
          )}
        </Panel>

        <Panel title="Storage" sub="Drive capacity as the BMC sees it">
          <div className="grid grid-cols-3 gap-4">
            <Figure label="Raw" value={`${s.rawTB} TB`} />
            <Figure label="In RAID volumes" value={`${s.inVolumesTB} TB`} />
            <Figure label="Not in any volume" value={`${s.unassignedTB} TB`} accent />
          </div>
          {storageTotal > 0 && (
            <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-muted">
              <div className="bg-primary/70" style={{ width: `${(s.inVolumesTB / storageTotal) * 100}%` }} title="In RAID volumes" />
              <div className="bg-emerald-500" style={{ width: `${(s.unassignedTB / storageTotal) * 100}%` }} title="Not in any volume" />
            </div>
          )}
          <p className="mt-3 text-xs text-muted-foreground">
            {s.serversWithVolumes} server{s.serversWithVolumes === 1 ? '' : 's'} report RAID volumes. {s.note}
          </p>
        </Panel>
      </div>

      <Panel title="Rack utilization" sub={`Racks counted as ${racks.sizeU}U. Height comes from each server's Height (U) field or its U range (e.g. 18-19); otherwise 1U is assumed.`}>
        {racks.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">No server has a rack set yet. Set the rack on the server page or with an Excel import.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {racks.items.map((r) => {
              const color = r.percent >= 90 ? 'bg-red-500' : r.percent >= 75 ? 'bg-amber-500' : 'bg-emerald-500';
              return (
                <div key={`${r.datacenter}/${r.rack}`} className="rounded-lg border border-border p-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-sm font-medium text-foreground">Rack {r.rack}</span>
                    <span className="text-sm font-semibold tabular-nums text-foreground">{r.percent}%</span>
                  </div>
                  <p className="truncate text-xs text-muted-foreground">{r.datacenter}</p>
                  <div className="mt-2 h-2 rounded-full bg-muted">
                    <div className={`h-2 rounded-full ${color}`} style={{ width: `${Math.min(100, r.percent)}%` }} />
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    {r.usedU}U used · <span className="font-medium text-foreground">{r.freeU}U free</span> · {r.servers} server{r.servers === 1 ? '' : 's'}
                    {r.assumedUnits > 0 && ` · ${r.assumedUnits} assumed 1U`}
                  </p>
                </div>
              );
            })}
          </div>
        )}
        {racks.serversWithoutRack > 0 && <p className="mt-3 text-xs text-muted-foreground">{racks.serversWithoutRack} server(s) have no rack set and are not counted.</p>}
      </Panel>

      <Panel title="Growth forecast" sub="Straight-line trend over IronWatch's daily inventory snapshots">
        {!f.ready ? (
          <p className="text-sm text-muted-foreground">
            {f.message} Snapshots so far: {f.snapshots}
            {f.snapshots > 1 ? ` over ${f.spanDays} days` : ''}.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1.5 font-medium">Metric</th>
                  <th className="py-1.5 text-right font-medium">Today</th>
                  <th className="py-1.5 text-right font-medium">Per month</th>
                  <th className="py-1.5 text-right font-medium">In 30 days</th>
                  <th className="py-1.5 text-right font-medium">In 60 days</th>
                  <th className="py-1.5 text-right font-medium">In 90 days</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(
                  [
                    ['servers', 'Servers', (n: number) => Math.round(n).toLocaleString()],
                    ['cores', 'CPU cores', (n: number) => Math.round(n).toLocaleString()],
                    ['ramGiB', 'Memory', ramText],
                    ['storageTB', 'Raw storage', (n: number) => `${n.toFixed(1)} TB`],
                  ] as const
                ).map(([k, label, fmt]) => {
                  const v = f.metrics[k];
                  return (
                    <tr key={k}>
                      <td className="py-2 text-foreground">{label}</td>
                      <td className="py-2 text-right tabular-nums text-foreground">{fmt(v.current)}</td>
                      <td className={`py-2 text-right tabular-nums ${v.perMonth > 0 ? 'text-emerald-600 dark:text-emerald-400' : v.perMonth < 0 ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground'}`}>
                        {v.perMonth > 0 ? '+' : v.perMonth < 0 ? '−' : ''}
                        {fmt(Math.abs(v.perMonth))}
                      </td>
                      <td className="py-2 text-right tabular-nums text-muted-foreground">{fmt(v.d30)}</td>
                      <td className="py-2 text-right tabular-nums text-muted-foreground">{fmt(v.d60)}</td>
                      <td className="py-2 text-right font-medium tabular-nums text-foreground">{fmt(v.d90)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-muted-foreground">
              Based on {f.snapshots} snapshots over {f.spanDays} days. More history makes the trend more reliable.
            </p>
          </div>
        )}
      </Panel>
    </div>
  );
}

function Panel({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <h2 className="text-sm font-semibold text-foreground">{title}</h2>
      {sub && <p className="mb-4 mt-0.5 text-xs text-muted-foreground">{sub}</p>}
      {children}
    </section>
  );
}

function Figure({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent?: boolean }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`mt-1 text-xl font-bold tabular-nums ${accent ? 'text-primary' : 'text-foreground'}`}>
        {value}
        {sub && <span className="ml-1 text-xs font-normal text-muted-foreground">{sub}</span>}
      </p>
    </div>
  );
}
