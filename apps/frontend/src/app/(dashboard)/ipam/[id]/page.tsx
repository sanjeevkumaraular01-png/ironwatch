'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, ArrowLeft, Download, Loader2, Plus, Radar, Radio, Scissors, Trash2, X } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '@/lib/api';
import { cn } from '@/lib/utils';
import { errText, Field, inputCls, Modal, UsageBar, useIsAdmin } from '@/components/locations/locations-shared';
import { ago, PURPOSE } from '@/components/ipam/ipam-shared';
import { NewSubnet } from '@/components/ipam/new-subnet';

interface Detail {
  id: string;
  cidr: string;
  name: string | null;
  vlan: number | null;
  gateway: string | null;
  purpose: string | null;
  location: string | null;
  notes: string | null;
  usable: number;
  firstUsable: string;
  lastUsable: string;
  parent: { id: string; cidr: string; name: string | null } | null;
  /** Direct child blocks with their own usage; this block's counts include them */
  children: Array<{ id: string; cidr: string; name: string | null; vlan: number | null; purpose: string | null; gateway: string | null; usable: number; assigned: number; reserved: number; seenOnly: number; unknown: number; free: number; percent: number }>;
  allocations: Array<{ id: string; subnetId: string; address: string; status: string; description: string | null; asset: { id: string; hostname: string | null } | null; customer: { id: string; name: string | null } | null }>;
  seenOnly: Array<{ address: string; servers: Array<{ id: string; hostname: string | null; role: string }> }>;
  conflicts: Array<{ address: string; reason: string }>;
  grid: Array<{ address: string; state: string; label: string | null; child?: string }> | null;
  nextFree: string | null;
  scanEnabled: boolean;
  scanEveryHours: number;
  autoImport: boolean;
  lastScanAt: string | null;
  /** Who answers on the network (ARP tables of switches and DC agents) */
  neighbors: Array<{
    address: string;
    recorded: { status: string; asset: { id: string; hostname: string | null } | null; customer: string | null; description: string | null } | null;
    onServers: Array<{ id: string; hostname: string | null; role: string }>;
    macs: Array<{ mac: string; vendor: string | null; server: { id: string; hostname: string | null } | null; lastSeenAt: string; sources: Array<{ kind: string; name: string | null; interface: string | null; vlan: number | null; lastSeenAt: string }> }>;
  }>;
}

const CELL: Record<string, string> = {
  free: 'bg-muted/40 text-muted-foreground hover:bg-primary/20',
  assigned: 'bg-primary/70 text-primary-foreground',
  reserved: 'bg-amber-500/70 text-black',
  seen: 'bg-sky-500/30 text-sky-100 ring-1 ring-sky-400/60',
  active: 'bg-rose-500/30 text-rose-100 ring-1 ring-rose-400/60',
  gateway: 'bg-fuchsia-500/60 text-white',
  network: 'bg-slate-700 text-slate-400',
  broadcast: 'bg-slate-700 text-slate-400',
};
const LEGEND: Array<[string, string]> = [
  ['free', 'Free'],
  ['assigned', 'Given out'],
  ['reserved', 'Reserved'],
  ['seen', 'On a server, not recorded'],
  ['active', 'Answers on the network, no server'],
  ['gateway', 'Gateway'],
  ['network', 'Network / broadcast'],
];

export default function SubnetPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const admin = useIsAdmin();
  const [giving, setGiving] = useState<string | null>(null);
  const [splitting, setSplitting] = useState(false);
  const [addingChild, setAddingChild] = useState(false);
  const { data: s, isLoading, isError } = useQuery({ queryKey: ['subnet', id], queryFn: () => apiGet<Detail>(`/ipam/subnets/${id}`) });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['subnet', id] });
    qc.invalidateQueries({ queryKey: ['subnets'] });
  };
  const release = useMutation({
    mutationFn: (a: { id: string; subnetId: string }) => apiDelete(`/ipam/subnets/${a.subnetId}/allocations/${a.id}`),
    onSuccess: () => {
      toast.success('Address released');
      refresh();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const record = useMutation({
    mutationFn: () => apiPost<{ recorded: number }>(`/ipam/subnets/${id}/record-seen`),
    onSuccess: (r) => {
      toast.success(`Recorded ${r.recorded} address${r.recorded === 1 ? '' : 'es'}`);
      refresh();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const scan = useMutation({
    mutationFn: () => apiPost<{ started: number }>(`/discovery/subnets/${id}/scan`),
    onSuccess: (r) => {
      toast.success(`${r.started} scan${r.started === 1 ? '' : 's'} started; results appear under Discovery`);
      refresh();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const remove = useMutation({
    mutationFn: () => apiDelete(`/ipam/subnets/${id}`),
    onSuccess: () => {
      toast.success('Subnet removed');
      qc.invalidateQueries({ queryKey: ['subnets'] });
      router.push('/ipam');
    },
    onError: (e) => toast.error(errText(e)),
  });

  if (isLoading) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>;
  if (isError || !s) return <p className="text-sm text-muted-foreground">This subnet could not be found.</p>;
  const byAddress = new Map(s.allocations.map((a) => [a.address, a]));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
        <Link href="/ipam" className="inline-flex items-center gap-1.5 hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> IP addresses
        </Link>
        {s.parent && (
          <>
            <span>/</span>
            <Link href={`/ipam/${s.parent.id}`} className="font-mono hover:text-foreground">
              {s.parent.cidr}
            </Link>
            {s.parent.name && <span className="text-xs">({s.parent.name})</span>}
          </>
        )}
      </div>

      <section className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-border bg-card p-5">
        <div>
          <h1 className="font-mono text-2xl font-bold tracking-tight">{s.cidr}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {[s.name, s.vlan ? `VLAN ${s.vlan}` : null, s.gateway ? `gateway ${s.gateway}` : 'no gateway set', s.location].filter(Boolean).join(' · ')}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Usable {s.firstUsable} – {s.lastUsable} ({s.usable}) · {s.allocations.length} recorded{s.children.length ? ` in this block and its ${s.children.length} child block${s.children.length === 1 ? '' : 's'}` : ''}
            {s.nextFree ? ` · next free ${s.nextFree}${s.children.length ? ' (outside the child blocks)' : ''}` : s.children.length ? ' · no free address outside the child blocks' : ' · full'}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Addresses set on servers are recorded by themselves every 10 minutes.
            {s.scanEnabled
              ? ` Scanned every ${s.scanEveryHours} h${s.lastScanAt ? `, last ${ago(s.lastScanAt)}` : ', not yet'}; ${s.autoImport ? 'what answers is added to Servers as discovered' : 'results stay under Discovery'}.`
              : s.parent
                ? ' Scanned as part of its parent block.'
                : ' Not scanned automatically.'}
          </p>
        </div>
        {admin && (
          <div className="flex flex-wrap gap-2">
            <button onClick={() => setGiving(s.nextFree ?? '')} disabled={!s.nextFree} className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
              <Plus className="h-4 w-4" /> Give an address
            </button>
            <button onClick={() => scan.mutate()} disabled={scan.isPending} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted">
              {scan.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Radar className="h-4 w-4" />} Scan now
            </button>
            {Number(s.cidr.split('/')[1]) < 30 && (
              <button onClick={() => setSplitting(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted">
                <Scissors className="h-4 w-4" /> Split into blocks
              </button>
            )}
            {s.seenOnly.length > 0 && (
              <button onClick={() => record.mutate()} disabled={record.isPending} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted">
                {record.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Record {s.seenOnly.length} found on servers
              </button>
            )}
            <button onClick={() => confirm(`Remove ${s.cidr} and its ${s.allocations.length} recorded addresses? Servers keep their IPs.`) && remove.mutate()} className="rounded-lg border border-border px-3 py-2 text-sm text-red-400 hover:bg-red-500/10" aria-label="Remove subnet">
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        )}
      </section>

      {(s.children.length > 0 || Number(s.cidr.split('/')[1]) <= 22) && (
        <section className="rounded-2xl border border-border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3">
            <h2 className="text-sm font-semibold">
              Blocks inside {s.cidr}
              {s.children.length > 0 && <span className="ml-2 font-normal text-muted-foreground">{s.children.length} · their addresses count in this block&apos;s totals</span>}
            </h2>
            {admin && (
              <button onClick={() => setAddingChild(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs hover:bg-muted">
                <Plus className="h-3.5 w-3.5" /> Add a block inside
              </button>
            )}
          </div>
          {!s.children.length ? (
            <p className="px-5 py-4 text-sm text-muted-foreground">No child blocks yet. Split this block (e.g. a /16 into /24s) or add one block inside it to manage a part of the range on its own, with its own gateway, VLAN and use.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                    <th className="px-5 py-2 font-medium">Block</th>
                    <th className="px-3 py-2 font-medium">Use</th>
                    <th className="px-3 py-2 font-medium">Usage</th>
                    <th className="px-3 py-2 text-right font-medium">Given</th>
                    <th className="px-3 py-2 text-right font-medium">Reserved</th>
                    <th className="px-3 py-2 text-right font-medium">Free</th>
                  </tr>
                </thead>
                <tbody>
                  {s.children.map((c) => (
                    <tr key={c.id} className="border-b border-border/60 last:border-0 hover:bg-muted/30">
                      <td className="px-5 py-2">
                        <Link href={`/ipam/${c.id}`} className="font-mono font-medium hover:text-primary">
                          {c.cidr}
                        </Link>
                        <span className="block text-xs text-muted-foreground">{[c.name, c.vlan ? `VLAN ${c.vlan}` : null, c.gateway ? `gw ${c.gateway}` : null].filter(Boolean).join(' · ') || '—'}</span>
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{c.purpose ? (PURPOSE[c.purpose] ?? c.purpose) : '—'}</td>
                      <td className="px-3 py-2">
                        <div className="w-32 space-y-1">
                          <span className="text-xs tabular-nums">{c.percent}%</span>
                          <UsageBar percent={c.percent} />
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {c.assigned}
                        {c.seenOnly > 0 && <span className="block text-[11px] text-amber-400">+{c.seenOnly} not recorded</span>}
                        {c.unknown > 0 && <span className="block text-[11px] text-rose-400">+{c.unknown} unknown</span>}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{c.reserved}</td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums text-emerald-400">{c.free}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {s.conflicts.length > 0 && (
        <div className="space-y-1 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          <p className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4" /> Address conflicts
          </p>
          {s.conflicts.map((c, i) => (
            <p key={i} className="font-mono text-xs">
              {c.address} <span className="font-sans">{c.reason}</span>
            </p>
          ))}
        </div>
      )}

      {s.grid && (
        <section className="rounded-2xl border border-border bg-card p-5">
          <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {LEGEND.map(([k, label]) => (
              <span key={k} className="inline-flex items-center gap-1.5">
                <span className={cn('h-3 w-3 rounded-sm', CELL[k])} /> {label}
              </span>
            ))}
          </div>
          <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${Math.min(16, s.grid.length)}, minmax(0, 1fr))` }}>
            {s.grid.map((g) => {
              const last = g.address.split('.')[3];
              const a = byAddress.get(g.address);
              return (
                <button
                  key={g.address}
                  type="button"
                  disabled={!admin || !(g.state === 'free' || a)}
                  onClick={() => (g.state === 'free' ? setGiving(g.address) : a && confirm(`Release ${g.address}${a.asset?.hostname ? ` from ${a.asset.hostname}` : ''}?`) && release.mutate(a))}
                  title={`${g.address}${g.label ? ` · ${g.label}` : ''} · ${LEGEND.find(([k]) => k === g.state)?.[1] ?? g.state}${g.child ? ` · in ${g.child}` : ''}`}
                  className={cn('h-8 rounded text-[10px] font-medium tabular-nums transition-colors disabled:cursor-default', CELL[g.state])}
                >
                  .{last}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Click a free address to give it out, or a given one to release it.{s.children.length ? ' An address inside a child block is recorded in that child.' : ''}</p>
        </section>
      )}

      <section className="rounded-2xl border border-border bg-card">
        <h2 className="border-b border-border px-5 py-3 text-sm font-semibold">Recorded addresses</h2>
        {!s.allocations.length ? (
          <p className="p-5 text-sm text-muted-foreground">Nothing recorded yet.</p>
        ) : (
          <ul className="divide-y divide-border/60">
            {s.allocations.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5 text-sm">
                <span className="w-32 font-mono">{a.address}</span>
                <span className={cn('rounded-md px-1.5 py-0.5 text-[11px] font-medium', a.status === 'RESERVED' ? 'bg-amber-500/15 text-amber-300' : 'bg-primary/15 text-primary')}>{a.status === 'RESERVED' ? 'Reserved' : 'Given'}</span>
                {a.asset && (
                  <Link href={`/assets/${a.asset.id}`} className="font-medium hover:text-primary">
                    {a.asset.hostname}
                  </Link>
                )}
                {a.customer && <span className="text-muted-foreground">for {a.customer.name}</span>}
                {a.description && <span className="text-muted-foreground">· {a.description}</span>}
                {admin && (
                  <button onClick={() => confirm(`Release ${a.address}?`) && release.mutate(a)} className="ml-auto rounded p-1 text-muted-foreground hover:text-red-400" aria-label={`Release ${a.address}`}>
                    <X className="h-4 w-4" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-border bg-card">
        <h2 className="flex items-center gap-2 border-b border-border px-5 py-3 text-sm font-semibold">
          <Radio className="h-4 w-4 text-primary" /> On the network
          <span className="font-normal text-muted-foreground">· from the ARP tables of switches and DC agents, refreshed every 5 minutes</span>
        </h2>
        {!s.neighbors.length ? (
          <p className="p-5 text-sm text-muted-foreground">
            Nothing reported yet. An Arista switch with an eAPI login reports its ARP table, and a DC agent 1.3 or newer reports the ARP cache of the machine it runs on, for the networks in its ALLOW_NETWORKS.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-5 py-2 font-medium">Address</th>
                  <th className="px-3 py-2 font-medium">MAC</th>
                  <th className="px-3 py-2 font-medium">Device</th>
                  <th className="px-3 py-2 font-medium">Seen by</th>
                  <th className="px-3 py-2 font-medium">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {s.neighbors.flatMap((n) =>
                  n.macs.map((m, i) => {
                    const server = m.server ?? n.recorded?.asset ?? n.onServers[0] ?? null;
                    return (
                      <tr key={`${n.address}-${m.mac}`} className="border-b border-border/60 last:border-0">
                        <td className="px-5 py-2 font-mono">{i === 0 ? n.address : ''}</td>
                        <td className="px-3 py-2 text-xs">
                          <span className="font-mono">{m.mac}</span>
                          {m.vendor && <span className="block text-muted-foreground">{m.vendor}</span>}
                        </td>
                        <td className="px-3 py-2">
                          {server ? (
                            <Link href={`/assets/${server.id}`} className="font-medium hover:text-primary">
                              {server.hostname ?? 'server'}
                            </Link>
                          ) : n.recorded ? (
                            <span className="text-muted-foreground">
                              {n.recorded.customer ?? n.recorded.description ?? (n.recorded.status === 'RESERVED' ? 'Reserved' : 'Given out')}
                              <span className="ml-1.5 rounded-md bg-muted px-1.5 py-0.5 text-[11px]">recorded</span>
                            </span>
                          ) : (
                            <Link href="/ipam/unknown" className="rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[11px] font-medium text-rose-300 hover:bg-rose-500/25">
                              Unknown device
                            </Link>
                          )}
                          {server && m.server && n.recorded?.asset && m.server.id !== n.recorded.asset.id && <span className="ml-2 text-xs text-red-400">not the server it is given to</span>}
                        </td>
                        <td className="px-3 py-2 text-xs text-muted-foreground">
                          {m.sources.map((src) => `${src.kind === 'switch' ? 'switch' : 'agent'} ${src.name ?? ''}${src.interface ? ` · ${src.interface}` : ''}${src.vlan ? ` · VLAN ${src.vlan}` : ''}`.trim()).join('; ')}
                        </td>
                        <td className="px-3 py-2 text-xs text-muted-foreground">{ago(m.lastSeenAt)}</td>
                      </tr>
                    );
                  }),
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {giving !== null && <GiveAddress subnetId={id} address={giving} onClose={() => setGiving(null)} onDone={refresh} />}
      {splitting && <SplitBlock subnetId={id} cidr={s.cidr} onClose={() => setSplitting(false)} onDone={refresh} />}
      {addingChild && <NewSubnet open onOpenChange={(o) => !o && setAddingChild(false)} initialCidr={`${s.cidr.split('/')[0]}/${Math.min(30, Number(s.cidr.split('/')[1]) + 8)}`} />}
    </div>
  );
}

function SplitBlock({ subnetId, cidr, onClose, onDone }: { subnetId: string; cidr: string; onClose: () => void; onDone: () => void }) {
  const current = Number(cidr.split('/')[1]);
  const options = Array.from({ length: Math.min(8, 30 - current) }, (_, i) => current + 1 + i);
  const [prefix, setPrefix] = useState(options.includes(24) ? 24 : options[Math.min(options.length - 1, 7)]);
  const split = useMutation({
    mutationFn: () => apiPost<{ created: number; moved: number }>(`/ipam/subnets/${subnetId}/split`, { prefix }),
    onSuccess: (r) => {
      toast.success(`${r.created} block${r.created === 1 ? '' : 's'} created${r.moved ? `, ${r.moved} recorded address${r.moved === 1 ? '' : 'es'} moved into them` : ''}`);
      onDone();
      onClose();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const count = 2 ** (prefix - current);
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`Split ${cidr}`}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          split.mutate();
        }}
      >
        <Field id="sp-prefix" label="Into blocks of" hint={`${count} block${count === 1 ? '' : 's'} of ${2 ** (32 - prefix)} addresses each. Ranges a child block already covers are left alone.`}>
          <select id="sp-prefix" value={prefix} onChange={(e) => setPrefix(Number(e.target.value))} className={inputCls}>
            {options.map((p) => (
              <option key={p} value={p}>
                /{p} ({2 ** (p - current)} blocks of {2 ** (32 - p)})
              </option>
            ))}
          </select>
        </Field>
        <p className="text-xs text-muted-foreground">The new blocks inherit this block&apos;s use, VLAN and location, are scanned as part of it, and take over the addresses already recorded in their range. You can rename or remove any of them afterwards; removing one moves its addresses back here.</p>
        <button type="submit" disabled={split.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          {split.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Split
        </button>
      </form>
    </Modal>
  );
}

function GiveAddress({ subnetId, address, onClose, onDone }: { subnetId: string; address: string; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ address, status: 'ASSIGNED', assetId: '', customerId: '', description: '' });
  const [q, setQ] = useState('');
  const { data: servers } = useQuery({
    queryKey: ['ipam-server-pick', q],
    queryFn: () => apiGet<{ items: Array<{ id: string; hostname: string; ipAddress: string | null }> }>('/assets', { search: q || undefined, limit: 20 }),
  });
  const { data: customers } = useQuery({ queryKey: ['customers'], queryFn: () => apiGet<Array<{ id: string; name: string }>>('/customers'), retry: false });
  const give = useMutation({
    mutationFn: () => apiPost(`/ipam/subnets/${subnetId}/allocations`, { address: f.address.trim() || undefined, status: f.status, assetId: f.assetId || undefined, customerId: f.customerId || undefined, description: f.description || undefined }),
    onSuccess: () => {
      toast.success('Address recorded');
      onDone();
      onClose();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Give an address">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          give.mutate();
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field id="ga-addr" label="Address" hint="Empty = next free">
            <input id="ga-addr" value={f.address} onChange={set('address')} className={`${inputCls} font-mono`} />
          </Field>
          <Field id="ga-status" label="As">
            <select id="ga-status" value={f.status} onChange={set('status')} className={inputCls}>
              <option value="ASSIGNED">Given to a server / customer</option>
              <option value="RESERVED">Reserved (held back)</option>
            </select>
          </Field>
        </div>
        <Field id="ga-search" label="Server (optional)">
          <input id="ga-search" value={q} onChange={(e) => setQ(e.target.value)} className={inputCls} placeholder="Search by name or IP" />
        </Field>
        <select id="ga-server" aria-label="Server" value={f.assetId} onChange={set('assetId')} className={inputCls} size={5}>
          <option value="">— no server —</option>
          {(servers?.items ?? []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.hostname} {a.ipAddress ? `(${a.ipAddress})` : ''}
            </option>
          ))}
        </select>
        {!!customers?.length && (
          <Field id="ga-customer" label="Customer (optional)">
            <select id="ga-customer" value={f.customerId} onChange={set('customerId')} className={inputCls}>
              <option value="">—</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field id="ga-desc" label="Note (optional)">
          <input id="ga-desc" value={f.description} onChange={set('description')} className={inputCls} placeholder="e.g. second public IP" maxLength={200} />
        </Field>
        <button type="submit" disabled={give.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          {give.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Record
        </button>
      </form>
    </Modal>
  );
}
