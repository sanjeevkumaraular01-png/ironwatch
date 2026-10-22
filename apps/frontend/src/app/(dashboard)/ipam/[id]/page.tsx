'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, ArrowLeft, Download, Loader2, Plus, Trash2, X } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '@/lib/api';
import { cn } from '@/lib/utils';
import { errText, Field, inputCls, Modal, useIsAdmin } from '@/components/locations/locations-shared';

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
  allocations: Array<{ id: string; address: string; status: string; description: string | null; asset: { id: string; hostname: string | null } | null; customer: { id: string; name: string | null } | null }>;
  seenOnly: Array<{ address: string; servers: Array<{ id: string; hostname: string | null; role: string }> }>;
  conflicts: Array<{ address: string; reason: string }>;
  grid: Array<{ address: string; state: string; label: string | null }> | null;
  nextFree: string | null;
}

const CELL: Record<string, string> = {
  free: 'bg-muted/40 text-muted-foreground hover:bg-primary/20',
  assigned: 'bg-primary/70 text-primary-foreground',
  reserved: 'bg-amber-500/70 text-black',
  seen: 'bg-sky-500/30 text-sky-100 ring-1 ring-sky-400/60',
  gateway: 'bg-fuchsia-500/60 text-white',
  network: 'bg-slate-700 text-slate-400',
  broadcast: 'bg-slate-700 text-slate-400',
};
const LEGEND: Array<[string, string]> = [
  ['free', 'Free'],
  ['assigned', 'Given out'],
  ['reserved', 'Reserved'],
  ['seen', 'On a server, not recorded'],
  ['gateway', 'Gateway'],
  ['network', 'Network / broadcast'],
];

export default function SubnetPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const admin = useIsAdmin();
  const [giving, setGiving] = useState<string | null>(null);
  const { data: s, isLoading, isError } = useQuery({ queryKey: ['subnet', id], queryFn: () => apiGet<Detail>(`/ipam/subnets/${id}`) });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['subnet', id] });
    qc.invalidateQueries({ queryKey: ['subnets'] });
  };
  const release = useMutation({
    mutationFn: (allocationId: string) => apiDelete(`/ipam/subnets/${id}/allocations/${allocationId}`),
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
      <Link href="/ipam" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> IP addresses
      </Link>

      <section className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-border bg-card p-5">
        <div>
          <h1 className="font-mono text-2xl font-bold tracking-tight">{s.cidr}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {[s.name, s.vlan ? `VLAN ${s.vlan}` : null, s.gateway ? `gateway ${s.gateway}` : 'no gateway set', s.location].filter(Boolean).join(' · ')}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Usable {s.firstUsable} – {s.lastUsable} ({s.usable}) · {s.allocations.length} recorded{s.nextFree ? ` · next free ${s.nextFree}` : ' · full'}
          </p>
        </div>
        {admin && (
          <div className="flex flex-wrap gap-2">
            <button onClick={() => setGiving(s.nextFree ?? '')} disabled={!s.nextFree} className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
              <Plus className="h-4 w-4" /> Give an address
            </button>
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
                  onClick={() => (g.state === 'free' ? setGiving(g.address) : a && confirm(`Release ${g.address}${a.asset?.hostname ? ` from ${a.asset.hostname}` : ''}?`) && release.mutate(a.id))}
                  title={`${g.address}${g.label ? ` · ${g.label}` : ''} · ${LEGEND.find(([k]) => k === g.state)?.[1] ?? g.state}`}
                  className={cn('h-8 rounded text-[10px] font-medium tabular-nums transition-colors disabled:cursor-default', CELL[g.state])}
                >
                  .{last}
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Click a free address to give it out, or a given one to release it.</p>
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
                  <button onClick={() => confirm(`Release ${a.address}?`) && release.mutate(a.id)} className="ml-auto rounded p-1 text-muted-foreground hover:text-red-400" aria-label={`Release ${a.address}`}>
                    <X className="h-4 w-4" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {giving !== null && <GiveAddress subnetId={id} address={giving} onClose={() => setGiving(null)} onDone={refresh} />}
    </div>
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
