'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import { AlertTriangle, CircleHelp, Network, Search, Share2 } from 'lucide-react';
import { apiGet } from '@/lib/api';
import { cn } from '@/lib/utils';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge, StatusDot } from '@/components/ui/status-badge';
import { bps } from '@/components/assets/switch-ports';
import type { AssetStatus } from '@/hooks/use-assets';

interface MapSwitch {
  id: string;
  hostname: string | null;
  status: AssetStatus;
  model: string | null;
  datacenter: string | null;
  rack: string | null;
  collectedAt: string | null;
  error: string | null;
  portsUp: number;
  portsTotal: number;
}
interface Device {
  id: string;
  hostname: string | null;
  status: AssetStatus;
  assetType: string;
  datacenter: string | null;
  rack: string | null;
  ipAddress: string | null;
}
interface Link {
  switchId: string;
  port: string;
  targetId: string;
  targetPort: string | null;
  status: 'up' | 'down' | 'disabled' | 'error' | null;
  speedMbps: number | null;
  vlan: number | null;
  inBps: number | null;
  outBps: number | null;
  source: 'lldp' | 'recorded' | 'both';
  mismatch?: { recordedId: string | null; seenId: string | null };
}
interface Unknown {
  switchId: string;
  port: string;
  systemName: string | null;
  chassisId: string | null;
  neighborPort: string | null;
}
interface NetworkMap {
  switches: MapSwitch[];
  devices: Device[];
  links: Link[];
  unknown: Unknown[];
}

const speed = (mbps: number | null) => (mbps == null ? '' : mbps >= 1000 ? `${mbps / 1000}G` : `${mbps}M`);
const shortPort = (p: string) => p.replace(/^Ethernet/, 'Et').replace(/^Management/, 'Ma');
/** Ethernet2/1 sorts before Ethernet10 */
const portKey = (p: string) => p.replace(/\d+/g, (d) => d.padStart(4, '0'));

const PORT_STATE: Record<string, string> = {
  up: 'border-green-500/50 bg-green-500/10',
  down: 'border-border bg-muted/60',
  disabled: 'border-border bg-muted/30 opacity-70',
  error: 'border-red-500/60 bg-red-500/10',
};

/** Which server is plugged into which switch port, from LLDP on the switches and the cabling recorded in IronWatch. */
export default function NetworkMapPage() {
  const [q, setQ] = useState('');
  const [dc, setDc] = useState('');
  const { data, isLoading } = useQuery({ queryKey: ['network-map'], queryFn: () => apiGet<NetworkMap>('/switches/map'), refetchInterval: 60_000 });

  const names = useMemo(() => {
    const m = new Map<string, { hostname: string | null; status: AssetStatus; isSwitch: boolean }>();
    for (const s of data?.switches ?? []) m.set(s.id, { hostname: s.hostname, status: s.status, isSwitch: true });
    for (const d of data?.devices ?? []) m.set(d.id, { hostname: d.hostname, status: d.status, isSwitch: false });
    return m;
  }, [data]);

  const centers = [...new Set((data?.switches ?? []).map((s) => s.datacenter).filter((x): x is string => !!x))].sort();
  const switches = (data?.switches ?? []).filter((s) => !dc || s.datacenter === dc);
  const needle = q.trim().toLowerCase();
  const matches = (id: string) => !!needle && (names.get(id)?.hostname ?? '').toLowerCase().includes(needle);
  const hits = needle ? (data?.links ?? []).filter((l) => matches(l.targetId)) : [];

  const serverLinks = (data?.links ?? []).filter((l) => !names.get(l.targetId)?.isSwitch);
  const uplinks = (data?.links ?? []).filter((l) => names.get(l.targetId)?.isSwitch);
  const mismatches = (data?.links ?? []).filter((l) => l.mismatch);
  const connectedServers = new Set(serverLinks.map((l) => l.targetId)).size;

  if (isLoading) return null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Network map</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Which server is plugged into which switch port. Links come from the switches themselves (LLDP, read every 5 minutes) and from the
            cabling recorded when a device was added.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {centers.length > 1 && (
            <select id="network-dc" value={dc} onChange={(e) => setDc(e.target.value)} className="h-9 rounded-lg border border-border bg-background px-2 text-sm">
              <option value="">All data centers</option>
              {centers.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}
          <label className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <input
              id="network-search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Find a server"
              className="h-9 w-56 rounded-lg border border-border bg-background pl-8 pr-2 text-sm"
            />
          </label>
        </div>
      </div>

      {!data?.switches.length ? (
        <EmptyState
          icon={Network}
          title="No switches yet"
          description="Add your switches as devices of type Switch with an Arista eAPI login. IronWatch then reads their ports every 5 minutes and draws the map."
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Switches" value={data.switches.length} />
            <Stat label="Servers connected" value={connectedServers} />
            <Stat label="Cabling differs from record" value={mismatches.length} warn={mismatches.length > 0} />
            <Stat label="Unknown devices on ports" value={data.unknown.length} />
          </div>

          {needle && (
            <div className="rounded-xl border border-border bg-card p-4 text-sm">
              {hits.length ? (
                <ul className="space-y-1">
                  {hits.map((l) => (
                    <li key={`${l.switchId}${l.port}`}>
                      <span className="font-medium">{names.get(l.targetId)?.hostname}</span>
                      {l.targetPort && <span className="text-muted-foreground"> ({l.targetPort})</span>} is on{' '}
                      <a href={`#sw-${l.switchId}`} className="font-medium text-primary hover:underline">
                        {names.get(l.switchId)?.hostname} {l.port}
                      </a>
                      {l.status && <span className="text-muted-foreground"> · port {l.status}</span>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground">No switch port has a server matching “{q}”.</p>
              )}
            </div>
          )}

          {uplinks.length > 0 && <Uplinks switches={switches} links={uplinks} names={names} />}

          {switches.map((s) => (
            <SwitchPanel
              key={s.id}
              sw={s}
              links={(data.links ?? []).filter((l) => l.switchId === s.id || (l.targetId === s.id && names.get(l.switchId)?.isSwitch))}
              unknown={data.unknown.filter((u) => u.switchId === s.id)}
              names={names}
              highlight={matches}
            />
          ))}
        </>
      )}
    </div>
  );
}

function Stat({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
  return (
    <div className={cn('rounded-xl border bg-card px-4 py-3', warn ? 'border-yellow-500/50' : 'border-border')}>
      <div className={cn('text-2xl font-semibold tabular-nums', warn ? 'text-yellow-600 dark:text-yellow-400' : 'text-foreground')}>{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}

/** Switch-to-switch links as a small diagram. */
function Uplinks({ switches, links, names }: { switches: MapSwitch[]; links: Link[]; names: Map<string, { hostname: string | null }> }) {
  const shown = switches.filter((s) => links.some((l) => l.switchId === s.id || l.targetId === s.id));
  if (shown.length < 2) return null;
  const perRow = Math.min(shown.length, 5);
  const W = 960;
  const colW = W / perRow;
  const rowH = 120;
  const pos = new Map(shown.map((s, i) => [s.id, { x: colW * (i % perRow) + colW / 2, y: Math.floor(i / perRow) * rowH + 40 }]));
  const H = Math.ceil(shown.length / perRow) * rowH;
  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-foreground">
        <Share2 className="h-4 w-4 text-muted-foreground" /> Links between switches
      </h2>
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${H}`} className="min-w-[640px]" role="img" aria-label="Links between switches">
          {links.map((l) => {
            const a = pos.get(l.switchId);
            const b = pos.get(l.targetId);
            if (!a || !b) return null;
            const down = l.status && l.status !== 'up';
            return (
              <g key={`${l.switchId}${l.port}`}>
                <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={down ? 'stroke-red-500' : 'stroke-primary'} strokeWidth={2} strokeDasharray={down ? '6 4' : undefined} />
                <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 6} textAnchor="middle" className="fill-muted-foreground text-[11px]">
                  {shortPort(l.port)}
                  {l.targetPort ? ` ↔ ${shortPort(l.targetPort)}` : ''} {speed(l.speedMbps)}
                </text>
              </g>
            );
          })}
          {shown.map((s) => {
            const p = pos.get(s.id)!;
            return (
              <a key={s.id} href={`#sw-${s.id}`}>
                <rect x={p.x - 80} y={p.y - 18} width={160} height={36} rx={8} className={cn('stroke-border', s.status === 'ONLINE' ? 'fill-card' : 'fill-yellow-500/10')} strokeWidth={1.5} />
                <text x={p.x} y={p.y + 4} textAnchor="middle" className="fill-foreground text-[12px] font-medium">
                  {(names.get(s.id)?.hostname ?? s.id).slice(0, 22)}
                </text>
              </a>
            );
          })}
        </svg>
      </div>
    </section>
  );
}

function SwitchPanel({
  sw,
  links,
  unknown,
  names,
  highlight,
}: {
  sw: MapSwitch;
  links: Link[];
  unknown: Unknown[];
  names: Map<string, { hostname: string | null; status: AssetStatus; isSwitch: boolean }>;
  highlight: (id: string) => boolean;
}) {
  type Tile = { port: string; link?: Link; peer?: { id: string; port: string | null }; unknown?: Unknown };
  const tiles: Tile[] = [];
  for (const l of links) {
    if (l.switchId === sw.id) tiles.push({ port: l.port, link: l, peer: { id: l.targetId, port: l.targetPort } });
    else tiles.push({ port: l.targetPort ?? '?', link: l, peer: { id: l.switchId, port: l.port } });
  }
  for (const u of unknown) tiles.push({ port: u.port, unknown: u });
  tiles.sort((a, b) => portKey(a.port).localeCompare(portKey(b.port)));

  return (
    <section id={`sw-${sw.id}`} className="scroll-mt-20 rounded-xl border border-border bg-card">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <Link href={`/assets/${sw.id}`} className="font-semibold text-foreground hover:underline">
            {sw.hostname ?? 'Switch'}
          </Link>
          <div className="text-xs text-muted-foreground">
            {[sw.model, sw.datacenter, sw.rack && `rack ${sw.rack}`].filter(Boolean).join(' · ')}
            {sw.portsTotal > 0 && ` · ${sw.portsUp} of ${sw.portsTotal} ports up`}
            {sw.collectedAt && ` · read ${formatDistanceToNow(new Date(sw.collectedAt), { addSuffix: true })}`}
          </div>
        </div>
        <StatusBadge status={sw.status} />
      </header>
      {sw.error && (
        <p className="flex items-center gap-2 border-b border-border bg-red-500/5 px-4 py-2 text-xs text-red-600 dark:text-red-400">
          <AlertTriangle className="h-3.5 w-3.5" /> Last read failed: {sw.error}
        </p>
      )}
      {tiles.length === 0 ? (
        <p className="px-4 py-4 text-sm text-muted-foreground">
          {sw.collectedAt ? 'No device on any port reports itself over LLDP, and no cabling is recorded for this switch.' : 'Not read yet. Add an Arista eAPI login on the switch so IronWatch can read its ports.'}
        </p>
      ) : (
        <ul className="grid gap-2 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {tiles.map((t) => {
            const peer = t.peer ? names.get(t.peer.id) : undefined;
            const lit = t.peer && highlight(t.peer.id);
            const state = t.link?.status ?? (t.unknown ? 'up' : null);
            return (
              <li
                key={`${t.port}${t.peer?.id ?? t.unknown?.systemName}`}
                className={cn(
                  'rounded-lg border px-3 py-2 text-sm',
                  state ? PORT_STATE[state] : 'border-dashed border-border',
                  t.link?.source === 'recorded' && 'border-dashed',
                  lit && 'ring-2 ring-primary',
                )}
              >
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="font-mono font-medium text-foreground">{shortPort(t.port)}</span>
                  <span className="tabular-nums">
                    {[speed(t.link?.speedMbps ?? null), t.link?.vlan != null && `VLAN ${t.link.vlan}`, state && state !== 'up' && state].filter(Boolean).join(' · ')}
                  </span>
                </div>
                {t.unknown ? (
                  <div className="mt-1 flex items-center gap-1.5 text-muted-foreground" title={`Not in IronWatch. Chassis ${t.unknown.chassisId ?? 'unknown'}`}>
                    <CircleHelp className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{t.unknown.systemName ?? t.unknown.chassisId ?? 'Unknown device'}</span>
                    {t.unknown.neighborPort && <span className="shrink-0 font-mono text-[11px]">{t.unknown.neighborPort}</span>}
                  </div>
                ) : (
                  <div className="mt-1 flex items-center gap-1.5">
                    {peer && <StatusDot status={peer.status} className="shrink-0" />}
                    <Link href={`/assets/${t.peer!.id}`} className="truncate font-medium text-foreground hover:underline">
                      {peer?.hostname ?? 'Device'}
                    </Link>
                    {t.peer!.port && <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{t.peer!.port}</span>}
                  </div>
                )}
                {t.link?.mismatch && (
                  <p className="mt-1 flex items-start gap-1 text-xs text-yellow-700 dark:text-yellow-400">
                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                    Recorded as {t.link.mismatch.recordedId ? (names.get(t.link.mismatch.recordedId)?.hostname ?? 'another device') : 'another device'}; the switch sees this one
                  </p>
                )}
                {t.link?.source === 'recorded' && <p className="mt-1 text-[11px] text-muted-foreground">Recorded cabling; the switch does not see it over LLDP</p>}
                {t.link?.status === 'up' && (t.link.inBps != null || t.link.outBps != null) && (
                  <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                    in {bps(t.link.inBps)} · out {bps(t.link.outBps)}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
