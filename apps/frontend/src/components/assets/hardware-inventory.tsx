'use client';

import { useState } from 'react';
import { format, formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import {
  Cpu,
  MemoryStick,
  HardDrive,
  Network,
  PlugZap,
  CircuitBoard,
  RefreshCw,
  AlertTriangle,
  Server,
  KeyRound,
  History,
  Microchip,
} from 'lucide-react';
import { useInventory, useInventoryHistory, useRefreshInventory, type HwInventory, type InventoryChange } from '@/hooks/use-inventory';

type Section = 'summary' | 'memory' | 'processors' | 'gpus' | 'storage' | 'network' | 'power' | 'firmware' | 'history';

const SECTIONS: { key: Section; label: string; icon: typeof Cpu }[] = [
  { key: 'summary', label: 'Summary', icon: Server },
  { key: 'memory', label: 'Memory', icon: MemoryStick },
  { key: 'processors', label: 'Processors', icon: Cpu },
  { key: 'gpus', label: 'GPUs / PCIe', icon: Microchip },
  { key: 'storage', label: 'Storage', icon: HardDrive },
  { key: 'network', label: 'Network', icon: Network },
  { key: 'power', label: 'Power supplies', icon: PlugZap },
  { key: 'firmware', label: 'Firmware', icon: CircuitBoard },
  { key: 'history', label: 'History', icon: History },
];

function HealthBadge({ health, state, absentLabel = 'Empty' }: { health: string | null; state?: string | null; absentLabel?: string }) {
  if (state === 'Absent') return <span className="text-xs text-muted-foreground">{absentLabel}</span>;
  const h = (health ?? '').toLowerCase();
  const cls =
    h === 'ok'
      ? 'bg-green-500/10 text-green-600 dark:text-green-400'
      : h === 'warning'
        ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
        : h === 'critical'
          ? 'bg-red-500/10 text-red-600 dark:text-red-400'
          : 'bg-muted text-muted-foreground';
  return <span className={`inline-flex rounded px-1.5 py-0.5 text-[11px] font-medium ${cls}`}>{health ?? 'Unknown'}</span>;
}

const dash = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v));
const tb = (gb: number) => (gb >= 1000 ? `${(gb / 1000).toFixed(gb >= 10_000 ? 0 : 1)} TB` : `${gb} GB`);
const speed = (mbps: number | null) => (!mbps ? '—' : mbps >= 1000 ? `${mbps / 1000} Gb/s` : `${mbps} Mb/s`);

function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border bg-muted/40 text-left text-xs text-muted-foreground">
            {head.map((h) => (
              <th key={h} className="whitespace-nowrap px-3 py-2 font-medium">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">{children}</tbody>
      </table>
    </div>
  );
}

const td = 'px-3 py-2 align-top';
const mono = 'font-mono text-xs';

/** Components that are not healthy, across all sections, for the Summary warning list. */
function problems(inv: HwInventory): string[] {
  const bad = (h: string | null) => !!h && h.toLowerCase() !== 'ok';
  return [
    ...inv.memory.filter((m) => m.populated && bad(m.health)).map((m) => `Memory ${m.slot}: ${m.health}`),
    ...inv.processors.filter((p) => bad(p.health)).map((p) => `${p.socket ?? p.id}: ${p.health}`),
    ...(inv.gpus ?? []).filter((g) => bad(g.health)).map((g) => `GPU ${g.model ?? g.name ?? g.id}${g.slot ? ` (${g.slot})` : ''}: ${g.health}`),
    ...inv.drives.filter((d) => d.failurePredicted).map((d) => `${d.name ?? d.id}: predicts its own failure (SMART) — replace soon`),
    ...inv.drives.filter((d) => bad(d.health)).map((d) => `${d.name ?? d.id}: ${d.health}`),
    ...inv.drives.filter((d) => d.lifeLeftPercent !== null && d.lifeLeftPercent <= 20).map((d) => `${d.name ?? d.id}: ${d.lifeLeftPercent}% life left`),
    ...inv.powerSupplies.filter((p) => p.state !== 'Absent' && bad(p.health)).map((p) => `${p.name ?? 'Power supply'}: ${p.health}`),
    ...inv.controllers.filter((c) => bad(c.health)).map((c) => `${c.model ?? c.id}: ${c.health}`),
  ];
}

export function HardwareInventory({
  assetId,
  hasRedfish = true,
  onAddCredential,
}: {
  assetId: string;
  /** false: the server has no Redfish credential, so reading would only fail */
  hasRedfish?: boolean;
  onAddCredential?: () => void;
}) {
  const { data: inv, isLoading } = useInventory(assetId);
  const refresh = useRefreshInventory(assetId);
  const [section, setSection] = useState<Section>('summary');
  const [showEmpty, setShowEmpty] = useState(false);

  const doRefresh = () =>
    refresh.mutate(undefined, { onSuccess: () => toast.success('Hardware inventory read from the BMC') });

  if (isLoading) return <div className="h-48 animate-pulse rounded-xl border border-border bg-card" />;

  if (!inv) {
    return (
      <div className="rounded-xl border border-border bg-card p-8 text-center">
        <MemoryStick className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
        <h3 className="font-semibold text-foreground">No hardware inventory yet</h3>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
          IronWatch reads CPUs, memory modules, drives, network ports, power supplies and firmware from the BMC over Redfish.
          It needs a Redfish credential on this server and refreshes by itself every 6 hours.
        </p>
        {hasRedfish ? (
          <button onClick={doRefresh} disabled={refresh.isPending}
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60">
            <RefreshCw className={`h-4 w-4 ${refresh.isPending ? 'animate-spin' : ''}`} /> Read hardware now
          </button>
        ) : (
          <>
            <p className="mx-auto mt-4 max-w-md rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
              This server has no Redfish credential yet. Add the BMC&apos;s username and password (for Dell iDRAC usually <span className="font-mono">root</span>, for HPE iLO <span className="font-mono">Administrator</span>), port 443.
            </p>
            <button onClick={onAddCredential}
              className="mt-4 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">
              <KeyRound className="h-4 w-4" /> Add Redfish credential
            </button>
          </>
        )}
      </div>
    );
  }

  const s = inv.system;
  const populated = inv.memory.filter((m) => m.populated);
  const installedGiB = Math.round(populated.reduce((n, m) => n + (m.sizeGiB ?? 0), 0) * 10) / 10;
  const totalDriveGB = inv.drives.reduce((n, d) => n + (d.capacityGB ?? 0), 0);
  const gpus = inv.gpus ?? [];
  const gpuGiB = gpus.reduce((n, g) => n + (g.memoryGiB ?? 0), 0);
  const psus = inv.powerSupplies.filter((p) => p.state !== 'Absent');
  // Every bay "Absent" on a server that is running: the BMC has no link to its power supplies (Giga Computing
  // R113 / MC62, ASRockRack ROMED8 have no PMBus), it is not two empty bays
  const psusUnseen = inv.powerSupplies.length > 0 && psus.length === 0;
  const psuWatts = psus.find((p) => p.capacityW)?.capacityW ?? null;
  const issues = problems(inv);
  const failed = Object.keys(inv.errors ?? {});
  const counts: Record<Section, number | null> = {
    summary: null,
    memory: inv.memory.length,
    processors: inv.processors.length,
    gpus: (inv.gpus ?? []).length,
    storage: inv.drives.length,
    network: inv.network.length,
    power: inv.powerSupplies.length,
    firmware: inv.firmware.length,
    history: null,
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-xl border border-border bg-muted p-1" role="tablist" aria-label="Hardware sections">
          {SECTIONS.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              role="tab"
              aria-selected={section === key}
              onClick={() => setSection(key)}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                section === key ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
              {counts[key] ? <span className="text-xs text-muted-foreground">{counts[key]}</span> : null}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span title={new Date(inv.collectedAt).toLocaleString()}>Read from BMC {formatDistanceToNow(new Date(inv.collectedAt), { addSuffix: true })}</span>
          <button onClick={doRefresh} disabled={refresh.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-accent disabled:opacity-60">
            <RefreshCw className={`h-3.5 w-3.5 ${refresh.isPending ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {failed.length > 0 && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
          <p>This BMC did not return: {failed.join(', ')}. The other sections are complete.</p>
          {/* Same reason for several sections (e.g. one timeout) is shown once */}
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {Object.entries(
              failed.reduce<Record<string, string[]>>((m, name) => {
                const reason = inv.errors?.[name] ?? 'unknown reason';
                (m[reason] ??= []).push(name);
                return m;
              }, {}),
            ).map(([reason, names]) => (
              <li key={reason} className="break-words">
                <span className="font-medium">{names.join(', ')}:</span> {reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {section === 'summary' && (
        <div className="space-y-4">
          {issues.length > 0 && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/5 p-4">
              <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-red-600 dark:text-red-400">
                <AlertTriangle className="h-4 w-4" /> {issues.length} component{issues.length === 1 ? '' : 's'} need attention
              </p>
              <ul className="space-y-0.5 text-sm text-foreground">
                {issues.map((i) => <li key={i}>• {i}</li>)}
              </ul>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <SummaryTile icon={Cpu} label="Processors" onClick={() => setSection('processors')}
              value={inv.processors.length ? `${inv.processors.length} × ${inv.processors[0].model ?? s?.processorModel ?? 'CPU'}` : s?.processorModel ?? '—'}
              sub={inv.processors.length ? `${inv.processors.reduce((n, p) => n + (p.cores ?? 0), 0)} cores · ${inv.processors.reduce((n, p) => n + (p.threads ?? 0), 0)} threads` : ''} />
            <SummaryTile icon={Microchip} label="GPUs" onClick={() => setSection('gpus')}
              value={gpus.length ? `${gpus.length} × ${gpus[0].model ?? gpus[0].name ?? 'GPU'}` : inv.errors?.pcie ? 'Not readable' : inv.gpus ? 'None reported' : '—'}
              sub={gpus.length ? (gpuGiB ? `${gpuGiB} GB total · ` : '') + `${gpus.filter((g) => (g.health ?? '').toLowerCase() === 'ok').length} healthy` : inv.errors?.pcie ? 'The BMC refused its PCIe list' : inv.gpus ? `${(inv.pcieDevices ?? []).length} PCIe devices, none a GPU` : 'Refresh to read'} />
            <SummaryTile icon={MemoryStick} label="Memory" onClick={() => setSection('memory')}
              value={`${installedGiB || s?.totalMemoryGiB || 0} GB`}
              sub={`${populated.length} of ${inv.memory.length} slots · ${inv.memorySummary ?? ''}`} />
            <SummaryTile icon={HardDrive} label="Storage" onClick={() => setSection('storage')}
              value={inv.drives.length ? `${inv.drives.length} drive${inv.drives.length === 1 ? '' : 's'} · ${tb(totalDriveGB)}` : inv.errors?.storage ? 'Not readable' : 'None reported'}
              sub={inv.controllers.map((c) => c.model).filter(Boolean).join(', ') || (inv.drives.length || inv.errors?.storage ? '' : 'The BMC lists no drives')} />
            <SummaryTile icon={PlugZap} label="Power supplies" onClick={() => setSection('power')}
              value={psus.length ? `${psus.length} × ${psuWatts ? `${psuWatts} W` : 'PSU'}` : psusUnseen ? 'Not detected' : inv.errors?.power ? 'Not readable' : '—'}
              sub={psus.length
                ? `${psus.filter((p) => (p.health ?? '').toLowerCase() === 'ok').length} healthy` + (inv.powerSupplies.length > psus.length ? ` · ${inv.powerSupplies.length - psus.length} bay${inv.powerSupplies.length - psus.length === 1 ? '' : 's'} empty` : '')
                : psusUnseen ? `${inv.powerSupplies.length} bays, none readable by the BMC` : ''} />
          </div>

          <dl className="grid gap-x-8 rounded-xl border border-border bg-card p-4 text-sm sm:grid-cols-2">
            {[
              ['Manufacturer', s?.manufacturer],
              ['Model', s?.model],
              ['Serial number', s?.serialNumber],
              ['Product ID / SKU', s?.sku],
              ['BIOS / System ROM', s?.biosVersion],
              ['Host name', s?.hostName],
              ['UUID', s?.uuid],
              ['Power', s?.powerState],
              ['Board / chassis', [inv.board?.manufacturer, inv.board?.model].filter(Boolean).join(' ') || null],
              ['Board serial', inv.board?.serialNumber],
              ['Board part number', inv.board?.partNumber],
              ['Asset tag (BMC)', s?.assetTag ?? inv.board?.assetTag],
              ['BMC firmware', [inv.board?.bmcModel, inv.board?.bmcFirmware].filter(Boolean).join(' ') || null],
              ['CPU generation', inv.processors.find((p) => p.generation)?.generation],
            ].map(([k, v]) => (
              <div key={k as string} className="flex justify-between gap-4 border-b border-border py-2 last:border-0">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="min-w-0 truncate text-right font-medium text-foreground" title={dash(v)}>{dash(v)}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">
            The BMC reports hardware, not what the operating system does with it: CPU usage, used/free RAM, disk usage, VLANs and NIC bonding inside the OS are not visible here.
          </p>
        </div>
      )}

      {section === 'memory' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-foreground">
              <span className="font-semibold">{installedGiB} GB</span> installed in {populated.length} of {inv.memory.length} slots
              {inv.memorySummary && <span className="text-muted-foreground"> · {inv.memorySummary}</span>}
            </p>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} className="accent-primary" />
              Show empty slots
            </label>
          </div>
          {/* Slot map: one block per slot, like the DIMM layout on the board */}
          <div className="flex flex-wrap gap-1" aria-hidden>
            {inv.memory.map((m) => {
              const h = (m.health ?? '').toLowerCase();
              const color = !m.populated ? 'border-dashed border-border bg-transparent' : h === 'ok' ? 'bg-green-500/80 border-green-600' : h === 'warning' ? 'bg-amber-500/80 border-amber-600' : h === 'critical' ? 'bg-red-500/80 border-red-600' : 'bg-muted-foreground/40 border-border';
              return <span key={m.id} title={`${m.slot}: ${m.populated ? `${m.sizeGiB} GB ${m.type ?? ''} ${m.health ?? ''}` : 'empty'}`} className={`h-6 w-3 rounded-sm border ${color}`} />;
            })}
          </div>
          <Table head={['Slot', 'Size', 'Type', 'Speed', 'Module', 'Manufacturer', 'Part number', 'Serial', 'Ranks', 'Health']}>
            {inv.memory.filter((m) => showEmpty || m.populated).map((m) => (
              <tr key={m.id} className={m.populated ? '' : 'text-muted-foreground'}>
                <td className={`${td} whitespace-nowrap font-medium`}>{m.slot}</td>
                {m.populated ? (
                  <>
                    <td className={`${td} whitespace-nowrap`}>{dash(m.sizeGiB)} GB</td>
                    <td className={td}>{dash(m.type)}</td>
                    <td className={`${td} whitespace-nowrap`}>{m.speedMTs ? `${m.speedMTs} MT/s` : '—'}</td>
                    <td className={td}>{dash(m.moduleType)}</td>
                    <td className={td}>{dash(m.manufacturer)}</td>
                    <td className={`${td} ${mono}`}>{dash(m.partNumber)}</td>
                    <td className={`${td} ${mono}`}>{dash(m.serialNumber)}</td>
                    <td className={td}>{dash(m.rankCount)}</td>
                    <td className={td}><HealthBadge health={m.health} state={m.state} /></td>
                  </>
                ) : (
                  <td className={td} colSpan={9}>Empty slot</td>
                )}
              </tr>
            ))}
          </Table>
        </div>
      )}

      {section === 'processors' && (
        <Table head={['Socket', 'Model', 'Generation', 'Cores', 'Threads', 'Max speed', 'Health']}>
          {inv.processors.map((p) => (
            <tr key={p.id}>
              <td className={`${td} font-medium`}>{dash(p.socket)}</td>
              <td className={td}>{dash(p.model)}</td>
              <td className={td}>{dash(p.generation ?? null)}</td>
              <td className={td}>{dash(p.cores)}</td>
              <td className={td}>{dash(p.threads)}</td>
              <td className={`${td} whitespace-nowrap`}>{p.maxSpeedMHz ? `${(p.maxSpeedMHz / 1000).toFixed(2)} GHz` : '—'}</td>
              <td className={td}><HealthBadge health={p.health} state={p.state} /></td>
            </tr>
          ))}
        </Table>
      )}

      {section === 'gpus' && (
        <div className="space-y-3">
          {gpus.length > 0 ? (
            <Table head={['GPU', 'Model', 'Memory', 'Slot', 'Firmware', 'Serial', 'Part number', 'Health']}>
              {gpus.map((g) => (
                <tr key={g.id}>
                  <td className={`${td} font-medium`}>{dash(g.name ?? g.id)}</td>
                  <td className={td}>{[g.manufacturer, g.model].filter(Boolean).join(' ') || '—'}</td>
                  <td className={`${td} whitespace-nowrap`}>{g.memoryGiB ? `${g.memoryGiB} GB` : '—'}</td>
                  <td className={td}>{dash(g.slot)}</td>
                  <td className={`${td} ${mono}`}>{dash(g.firmware)}</td>
                  <td className={`${td} ${mono}`}>{dash(g.serialNumber)}</td>
                  <td className={`${td} ${mono}`}>{dash(g.partNumber)}</td>
                  <td className={td}><HealthBadge health={g.health} state={g.state} /></td>
                </tr>
              ))}
            </Table>
          ) : (
            <div className="rounded-lg border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
              {inv.errors?.pcie
                ? 'The BMC did not let IronWatch read its PCIe device list, so GPUs cannot be seen here.'
                : inv.gpus
                  ? 'This BMC lists no GPU: none is installed, or the BMC does not expose it (the OS still sees it). Every PCIe device it does list is below.'
                  : 'GPUs were not read yet: click Refresh.'}
            </div>
          )}
          {(inv.pcieDevices ?? []).length > 0 && (
            <>
              <h4 className="pt-2 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">All PCIe devices</h4>
              <Table head={['Device', 'Class', 'Vendor', 'Model', 'IDs', 'Slot', 'Firmware', 'Health']}>
                {(inv.pcieDevices ?? []).map((d) => (
                  <tr key={d.id}>
                    <td className={`${td} font-medium`}>{dash(d.name ?? d.id)}</td>
                    <td className={td}>{d.deviceClass ? d.deviceClass.replace(/([a-z])([A-Z])/g, '$1 $2') : '—'}</td>
                    <td className={td}>{dash(d.manufacturer)}</td>
                    <td className={td}>{dash(d.model)}</td>
                    <td className={`${td} ${mono}`}>{d.vendorId ? `${d.vendorId}:${d.deviceId ?? '????'}` : '—'}</td>
                    <td className={td}>{dash(d.slot)}</td>
                    <td className={`${td} ${mono}`}>{dash(d.firmware)}</td>
                    <td className={td}><HealthBadge health={d.health} state={d.state} /></td>
                  </tr>
                ))}
              </Table>
            </>
          )}
        </div>
      )}

      {section === 'storage' && (
        <div className="space-y-3">
          {inv.drives.length === 0 && inv.controllers.length === 0 && !inv.errors?.storage && (
            <div className="rounded-lg border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
              The BMC lists no drives. Disks on the board&apos;s own SATA or NVMe ports, without a RAID controller, are not visible to the BMC; only the operating system sees them.
            </div>
          )}
          {inv.controllers.length > 0 && (
            <Table head={['Controller', 'Model', 'Firmware', 'Health']}>
              {inv.controllers.map((c) => (
                <tr key={c.id}>
                  <td className={`${td} font-medium`}>{dash(c.name ?? c.id)}</td>
                  <td className={td}>{dash(c.model)}</td>
                  <td className={`${td} ${mono}`}>{dash(c.firmware)}</td>
                  <td className={td}><HealthBadge health={c.health} state={c.state} /></td>
                </tr>
              ))}
            </Table>
          )}
          {(inv.volumes ?? []).length > 0 && (
            <Table head={['RAID volume', 'RAID level', 'Capacity', 'Drives', 'Controller', 'Health']}>
              {(inv.volumes ?? []).map((v) => (
                <tr key={v.id}>
                  <td className={`${td} font-medium`}>{dash(v.name ?? v.id)}</td>
                  <td className={td}>{dash(v.raidType)}</td>
                  <td className={`${td} whitespace-nowrap`}>{v.capacityGB ? tb(v.capacityGB) : '—'}</td>
                  <td className={td}>{v.driveIds.length || '—'}</td>
                  <td className={td}>{dash(v.controller)}</td>
                  <td className={td}><HealthBadge health={v.health} state={v.state} /></td>
                </tr>
              ))}
            </Table>
          )}
          <Table head={['Drive', 'RAID group', 'Model', 'Capacity', 'Type', 'Interface', 'Life left', 'Serial', 'Firmware', 'Health']}>
            {inv.drives.map((d) => (
              <tr key={d.id}>
                <td className={`${td} font-medium`}>{dash(d.name ?? d.id)}</td>
                <td className={td}>
                  {(inv.volumes ?? []).filter((v) => v.driveIds.includes(d.id)).map((v) => `${v.name ?? v.id}${v.raidType ? ` (${v.raidType})` : ''}`).join(', ') ||
                    ((inv.volumes ?? []).length ? 'Unassigned' : '—')}
                </td>
                <td className={td}>{dash(d.model)}</td>
                <td className={`${td} whitespace-nowrap`}>{d.capacityGB ? tb(d.capacityGB) : '—'}</td>
                <td className={td}>{dash(d.mediaType)}</td>
                <td className={td}>{dash(d.protocol)}</td>
                <td className={`${td} ${d.lifeLeftPercent !== null && d.lifeLeftPercent <= 5 ? 'font-semibold text-red-600 dark:text-red-400' : d.lifeLeftPercent !== null && d.lifeLeftPercent <= 20 ? 'text-amber-600 dark:text-amber-400' : ''}`}>{d.lifeLeftPercent !== null ? `${d.lifeLeftPercent}%` : '—'}</td>
                <td className={`${td} ${mono}`}>{dash(d.serialNumber)}</td>
                <td className={`${td} ${mono}`}>{dash(d.firmware)}</td>
                <td className={td}>
                  <HealthBadge health={d.health} state={d.state} />
                  {d.failurePredicted && (
                    <span className="ml-1.5 whitespace-nowrap rounded-full border border-red-500/40 bg-red-500/10 px-2 py-0.5 text-[11px] font-medium text-red-600 dark:text-red-400" title="The drive's SMART data predicts it will fail">
                      Failure predicted
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        </div>
      )}

      {section === 'network' && (
        <Table head={['Port', 'MAC address', 'Speed', 'Link', 'IPv4', 'VLAN', 'Health']}>
          {inv.network.map((n) => (
            <tr key={n.id}>
              <td className={`${td} font-medium`}>{dash(n.name ?? n.id)}</td>
              <td className={`${td} ${mono}`}>{dash(n.mac)}</td>
              <td className={`${td} whitespace-nowrap`}>{speed(n.speedMbps)}</td>
              <td className={td}>
                <span className={n.linkStatus === 'LinkUp' ? 'text-green-600 dark:text-green-400' : 'text-muted-foreground'}>
                  {n.linkStatus === 'LinkUp' ? 'Up' : n.linkStatus === 'LinkDown' ? 'Down' : dash(n.linkStatus)}
                </span>
              </td>
              <td className={`${td} ${mono}`}>{n.ipv4.join(', ') || '—'}</td>
              <td className={td}>{n.vlanIds?.length ? n.vlanIds.join(', ') : '—'}</td>
              <td className={td}><HealthBadge health={n.health} state={n.state} /></td>
            </tr>
          ))}
        </Table>
      )}

      {section === 'power' && (
        <div className="space-y-3">
          {psusUnseen && (
            <div className="rounded-lg border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
              The BMC reports all {inv.powerSupplies.length} power-supply bays as empty{s?.powerState === 'On' ? ' although the server is powered on' : ''}.
              On this board{[s?.manufacturer, s?.model].filter(Boolean).length ? ` (${[s?.manufacturer, s?.model].filter(Boolean).join(' ')})` : ''} the power supplies have no PMBus link to the BMC,
              so their model, wattage and health cannot be read here. Power draw is not measured on it either.
            </div>
          )}
          <Table head={['Power supply', 'Model', 'Capacity', 'Manufacturer', 'Serial', 'Firmware', 'Health']}>
            {inv.powerSupplies.map((p, k) => (
              <tr key={`${p.name}-${k}`}>
                <td className={`${td} font-medium`}>{dash(p.name)}</td>
                <td className={td}>{dash(p.model)}</td>
                <td className={td}>{p.capacityW ? `${p.capacityW} W` : '—'}</td>
                <td className={td}>{dash(p.manufacturer)}</td>
                <td className={`${td} ${mono}`}>{dash(p.serialNumber)}</td>
                <td className={`${td} ${mono}`}>{dash(p.firmware)}</td>
                <td className={td}><HealthBadge health={p.health} state={p.state} absentLabel={psusUnseen ? 'Not detected' : 'Empty'} /></td>
              </tr>
            ))}
          </Table>
        </div>
      )}

      {section === 'firmware' && (
        <Table head={['Component', 'Version', 'Updateable']}>
          {inv.firmware.map((f, i) => (
            <tr key={f.id ?? `${f.name}-${i}`} className={f.state && f.state !== 'installed' ? 'text-muted-foreground' : undefined}>
              <td className={`${td} font-medium`}>{f.name}</td>
              <td className={`${td} ${mono}`}>
                {dash(f.version)}
                {f.state && f.state !== 'installed' && <span className="ml-2 text-xs font-sans">({f.state})</span>}
              </td>
              <td className={td}>{f.updateable === null ? '—' : f.updateable ? 'Yes' : 'No'}</td>
            </tr>
          ))}
        </Table>
      )}

      {section === 'history' && <HardwareHistory assetId={assetId} />}
    </div>
  );
}

const ACTION_STYLE: Record<InventoryChange['action'], string> = {
  added: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  removed: 'bg-red-500/10 text-red-700 dark:text-red-400',
  replaced: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  changed: 'bg-blue-500/10 text-blue-700 dark:text-blue-400',
};

/** What was fitted in this server before: every read that found different parts, newest first. */
function HardwareHistory({ assetId }: { assetId: string }) {
  const { data, isLoading } = useInventoryHistory(assetId);
  if (isLoading) return <p className="py-8 text-center text-sm text-muted-foreground">Loading history…</p>;
  if (!data?.length) {
    return (
      <p className="rounded-xl border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
        No history yet. The next hardware read becomes the starting point; after that every DIMM, drive, power supply, CPU or
        network card that is added, removed or swapped, and every firmware update, is recorded here.
      </p>
    );
  }
  return (
    <ol className="space-y-3">
      {data.map((rev) => (
        <li key={rev.id} className="rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm font-semibold text-foreground">
              {format(new Date(rev.collectedAt), 'dd MMM yyyy, HH:mm')}
              <span className="ml-2 text-xs font-normal text-muted-foreground">{formatDistanceToNow(new Date(rev.collectedAt), { addSuffix: true })}</span>
            </p>
            <p className="text-xs text-muted-foreground">
              {rev.baseline ? 'First read: starting point' : `${rev.changes.length} change${rev.changes.length === 1 ? '' : 's'}`}
            </p>
          </div>
          {rev.changes.length > 0 && (
            <ul className="mt-3 divide-y divide-border">
              {rev.changes.map((c, i) => (
                <li key={i} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2 text-sm">
                  <span className={`w-20 shrink-0 rounded-full px-2 py-0.5 text-center text-xs font-medium capitalize ${ACTION_STYLE[c.action]}`}>{c.action}</span>
                  <span className="w-40 shrink-0 font-medium text-foreground">
                    {c.component} · {c.item}
                  </span>
                  <span className="min-w-0 flex-1 text-muted-foreground">
                    {c.before && <span className={c.after ? 'line-through decoration-red-500/60' : ''}>{c.before}</span>}
                    {c.before && c.after && <span className="mx-1.5">→</span>}
                    {c.after && <span className="text-foreground">{c.after}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
}

function SummaryTile({ icon: Icon, label, value, sub, onClick }: { icon: typeof Cpu; label: string; value: string; sub: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="rounded-xl border border-border bg-card p-4 text-left transition-colors hover:bg-accent/40">
      <p className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <Icon className="h-3.5 w-3.5" /> {label}
      </p>
      <p className="mt-1.5 truncate text-lg font-semibold text-foreground" title={value}>{value}</p>
      {sub && <p className="mt-0.5 truncate text-xs text-muted-foreground" title={sub}>{sub}</p>}
    </button>
  );
}
