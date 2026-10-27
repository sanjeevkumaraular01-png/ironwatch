'use client';

import Link from 'next/link';
import { AlertTriangle, Cpu, HardDrive, MemoryStick, Server, ShieldCheck } from 'lucide-react';
import { InventoryShell, HealthPill } from '@/components/inventory/inventory-shell';
import { useDiskRisks, useFirmwareGaps, useFleetSummary, ramText, WARRANTY_LABEL, type FleetSummary, type Health, type WarrantyBucket } from '@/hooks/use-fleet';

const HEALTH_COLOR: Record<Health, string> = { OK: 'bg-emerald-500', Warning: 'bg-amber-500', Critical: 'bg-red-500', Unknown: 'bg-slate-400 dark:bg-slate-600' };
const WARRANTY_COLOR: Record<WarrantyBucket, string> = {
  expired: 'bg-red-500',
  expiring30: 'bg-orange-500',
  expiring90: 'bg-amber-500',
  expiring365: 'bg-yellow-400',
  active: 'bg-emerald-500',
  unknown: 'bg-slate-400 dark:bg-slate-600',
};

export default function InventoryOverviewPage() {
  const { data, isLoading } = useFleetSummary();

  return (
    <InventoryShell title="Hardware Inventory" subtitle="Every server's CPU, memory, storage, network and firmware, read from its BMC">
      {isLoading || !data ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl border border-border bg-card" />
          ))}
        </div>
      ) : (
        <Overview s={data} />
      )}
    </InventoryShell>
  );
}

function Overview({ s }: { s: FleetSummary }) {
  const notRead = s.servers - s.withInventory;
  return (
    <div className="space-y-5">
      {s.sync.finishedAt && s.sync.failed > 0 && !s.sync.running && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
          <p className="font-medium text-foreground">
            Last sync: {s.sync.total - s.sync.failed} of {s.sync.total} servers read; {s.sync.failed} could not be read.
          </p>
          <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
            {s.sync.errors.slice(0, 5).map((e, i) => (
              <li key={i}>
                <span className="font-medium text-foreground">{e.hostname}</span>: {e.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Kpi icon={Server} label="Servers" value={s.servers.toLocaleString()} sub={`${s.withInventory} read from BMC${notRead ? ` · ${notRead} not yet` : ''}`} href="/inventory/explorer" />
        <Kpi icon={Cpu} label="CPU cores" value={s.cores.toLocaleString()} sub={`${s.sockets} sockets · ${s.threads.toLocaleString()} threads`} />
        <Kpi icon={MemoryStick} label="Memory" value={ramText(s.ramGiB)} sub={`${s.dimmsPopulated} of ${s.dimmSlots} DIMM slots used`} />
        <Kpi icon={HardDrive} label="Raw storage" value={`${s.storageTB.toLocaleString()} TB`} sub={`${s.driveCount} drives · ${s.drives.NVMe} NVMe · ${s.drives.SSD} SSD · ${s.drives.HDD} HDD`} />
        <Kpi icon={ShieldCheck} label="Warranty attention" value={String(s.warranty.expired + s.warranty.expiring30 + s.warranty.expiring90)} sub={`${s.warranty.expired} expired · ${s.warranty.expiring30 + s.warranty.expiring90} within 90 days`} />
      </div>

      {s.withRedfish === 0 && (
        <div className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          No server has a Redfish login saved yet. Add one under a server&apos;s <span className="font-medium text-foreground">Credentials</span> tab, then press <span className="font-medium text-foreground">Sync all</span>.
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Health">
          <StackBar total={s.servers} parts={(['Critical', 'Warning', 'OK', 'Unknown'] as Health[]).map((h) => ({ key: h, label: h === 'Unknown' ? 'Not read' : h, value: s.health[h], color: HEALTH_COLOR[h] }))} />
        </Panel>
        <Panel title="Warranty" note={s.warranty.unknown ? `${s.warranty.unknown} without a warranty date. Add it on the server page or with an Excel import.` : undefined}>
          <StackBar
            total={s.servers}
            parts={(['expired', 'expiring30', 'expiring90', 'expiring365', 'active', 'unknown'] as WarrantyBucket[]).map((w) => ({ key: w, label: WARRANTY_LABEL[w], value: s.warranty[w], color: WARRANTY_COLOR[w] }))}
          />
        </Panel>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Panel title="Vendors">
          <BarList items={s.vendors} />
        </Panel>
        <Panel title="Models">
          <BarList items={s.models} />
        </Panel>
        <Panel title="CPU generations">
          <BarList items={s.cpuGenerations} empty="Read the servers' inventory to see CPUs" />
        </Panel>
      </div>

      <DiskRiskPanel />

      <FirmwarePanel />

      <div className="grid gap-5 lg:grid-cols-3">
        <Panel title="Data centers">
          <BarList items={s.datacenters} empty="No data center set on any server" />
        </Panel>
        <div className="lg:col-span-2">
          <Panel title="Needs attention">
            {s.attention.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No hardware warnings in the last inventory read.</p>
            ) : (
              <ul className="divide-y divide-border">
                {s.attention.map((a) => (
                  <li key={a.id} className="flex items-start gap-3 py-2.5">
                    <AlertTriangle className={`mt-0.5 h-4 w-4 shrink-0 ${a.health === 'Critical' ? 'text-red-500' : 'text-amber-500'}`} />
                    <div className="min-w-0 flex-1">
                      <Link href={`/assets/${a.id}?tab=hardware`} className="text-sm font-medium text-foreground hover:text-primary">
                        {a.hostname}
                      </Link>
                      <p className="truncate text-xs text-muted-foreground">{a.problems.join(' · ') || 'Reported unhealthy'}</p>
                    </div>
                    <HealthPill health={a.health} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

/** Disks failing or wearing out across the fleet; hidden while every disk is healthy. */
function DiskRiskPanel() {
  const { data } = useDiskRisks();
  if (!data?.length) return null;
  const critical = data.filter((d) => d.level === 'critical').length;
  return (
    <section className={`rounded-xl border p-5 ${critical ? 'border-red-500/40 bg-red-500/5' : 'border-amber-500/40 bg-amber-500/5'}`}>
      <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <HardDrive className={`h-4 w-4 ${critical ? 'text-red-500' : 'text-amber-500'}`} />
        Disks at risk: {data.length}
        {critical > 0 && <span className="text-xs font-medium text-red-600 dark:text-red-400">({critical} failing — replace soon)</span>}
      </h2>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="text-left text-[11px] uppercase tracking-wider text-muted-foreground">
            <tr>
              <th className="py-1.5 pr-3">Server</th>
              <th className="py-1.5 pr-3">Location</th>
              <th className="py-1.5 pr-3">Disk</th>
              <th className="py-1.5 pr-3">Serial</th>
              <th className="py-1.5">Why</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {data.map((r) => (
              <tr key={`${r.assetId}-${r.drive.serialNumber ?? r.drive.id}`}>
                <td className="py-2 pr-3">
                  <Link href={`/assets/${r.assetId}?tab=hardware`} className="font-medium text-foreground hover:text-primary">
                    {r.hostname}
                  </Link>
                </td>
                <td className="py-2 pr-3 text-xs text-muted-foreground">{[r.datacenter, r.rack && `Rack ${r.rack}`].filter(Boolean).join(' · ') || '—'}</td>
                <td className="py-2 pr-3 text-xs">{[r.drive.name ?? r.drive.id, r.drive.capacityGB ? `${r.drive.capacityGB} GB` : null, r.drive.mediaType, r.drive.model].filter(Boolean).join(' · ')}</td>
                <td className="py-2 pr-3 font-mono text-xs">{r.drive.serialNumber ?? '—'}</td>
                <td className={`py-2 text-xs font-medium ${r.level === 'critical' ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400'}`}>{r.reason}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Kpi({ icon: Icon, label, value, sub, href }: { icon: React.ElementType; label: string; value: string; sub: string; href?: string }) {
  const body = (
    <>
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
        <Icon className="h-4 w-4 text-muted-foreground" />
      </div>
      <p className="mt-2 text-2xl font-bold tabular-nums text-foreground">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{sub}</p>
    </>
  );
  const cls = 'block rounded-xl border border-border bg-card p-4';
  return href ? (
    <Link href={href} className={`${cls} transition-colors hover:border-primary/50`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function Panel({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <h2 className="mb-3 text-sm font-semibold text-foreground">{title}</h2>
      {children}
      {note && <p className="mt-3 text-xs text-muted-foreground">{note}</p>}
    </section>
  );
}

function StackBar({ total, parts }: { total: number; parts: Array<{ key: string; label: string; value: number; color: string }> }) {
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full bg-muted">
        {total > 0 && parts.filter((p) => p.value).map((p) => <div key={p.key} className={p.color} style={{ width: `${(p.value / total) * 100}%` }} title={`${p.label}: ${p.value}`} />)}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
        {parts.map((p) => (
          <div key={p.key} className="flex items-center gap-2 text-sm">
            <span className={`h-2.5 w-2.5 rounded-sm ${p.color}`} />
            <span className="text-muted-foreground">{p.label}</span>
            <span className="ml-auto font-medium tabular-nums text-foreground">{p.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function BarList({ items, empty = 'No data yet' }: { items: Array<{ name: string; value: number }>; empty?: string }) {
  if (!items.length) return <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>;
  const max = Math.max(...items.map((i) => i.value));
  return (
    <ul className="space-y-2">
      {items.map((i) => (
        <li key={i.name}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate text-foreground" title={i.name}>
              {i.name}
            </span>
            <span className="tabular-nums text-muted-foreground">{i.value}</span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-muted">
            <div className="h-1.5 rounded-full bg-primary/70" style={{ width: `${(i.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function FirmwarePanel() {
  const { data } = useFirmwareGaps();
  if (!data) return null;
  return (
    <Panel title="Firmware updates" note="Compared within each model: the newest BIOS and BMC firmware already running in your fleet. Servers on older versions are listed so updates can be planned.">
      {data.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">Every server runs the newest BIOS and BMC firmware seen for its model.</p>
      ) : (
        <ul className="divide-y divide-border">
          {data.map((g) => (
            <li key={`${g.model}-${g.component}`} className="py-2.5 text-sm">
              <p className="text-foreground">
                <span className="font-medium">{g.model}</span> · {g.component} newest <span className="font-mono">{g.newest}</span>
                <span className="ml-2 text-xs text-amber-600 dark:text-amber-400">
                  {g.behind.length} of {g.servers} behind
                </span>
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {g.behind.map((b, i) => (
                  <span key={b.id}>
                    {i > 0 && ', '}
                    <Link href={`/assets/${b.id}?tab=hardware`} className="hover:text-primary">
                      {b.hostname}
                    </Link>{' '}
                    ({b.version})
                  </span>
                ))}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
