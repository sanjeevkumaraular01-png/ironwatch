'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowRight, Loader2, Network, Plus } from 'lucide-react';
import { apiGet, apiPost } from '@/lib/api';
import { errText, Field, inputCls, Modal, UsageBar, useIsAdmin } from '@/components/locations/locations-shared';

interface SubnetRow {
  id: string;
  cidr: string;
  name: string | null;
  vlan: number | null;
  gateway: string | null;
  purpose: string | null;
  location: string | null;
  usable: number;
  assigned: number;
  reserved: number;
  seenOnly: number;
  /** Answers on the network (ARP) with no server in IronWatch */
  unknown: number;
  free: number;
  percent: number;
  scanEnabled: boolean;
  scanEveryHours: number;
  lastScanAt: string | null;
}

const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

const PURPOSE: Record<string, string> = { public: 'Public', private: 'Private', management: 'Management', ipmi: 'BMC / IPMI' };

export default function IpamPage() {
  const admin = useIsAdmin();
  const [adding, setAdding] = useState(false);
  const { data, isLoading, isError } = useQuery({ queryKey: ['subnets'], queryFn: () => apiGet<SubnetRow[]>('/ipam/subnets') });
  const total = (data ?? []).reduce((t, s) => ({ usable: t.usable + s.usable, free: t.free + s.free }), { usable: 0, free: 0 });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Network className="h-6 w-6 text-primary" /> IP addresses
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">Your IPv4 blocks, which address belongs to which server or customer, and what is still free. Addresses set on servers are recorded by themselves, and switches and DC agents report what else answers on the network, so nothing is handed out twice.</p>
        </div>
        {admin && (
          <button onClick={() => setAdding(true)} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90">
            <Plus className="h-4 w-4" /> New subnet
          </button>
        )}
      </div>

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-5 py-3 font-medium">Subnet</th>
                <th className="px-3 py-3 font-medium">Use</th>
                <th className="px-3 py-3 font-medium">Usage</th>
                <th className="px-3 py-3 text-right font-medium">Given</th>
                <th className="px-3 py-3 text-right font-medium">Reserved</th>
                <th className="px-3 py-3 text-right font-medium">Free</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-5 py-6 text-muted-foreground">
                    <Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading…
                  </td>
                </tr>
              ) : isError ? (
                <tr>
                  <td colSpan={7} className="px-5 py-6 text-muted-foreground">IP addresses need access to all servers; ask an administrator.</td>
                </tr>
              ) : !data?.length ? (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-muted-foreground">No subnets yet. Add your first block, e.g. 163.227.190.0/24.</td>
                </tr>
              ) : (
                data.map((s) => (
                  <tr key={s.id} className="group border-b border-border/60 last:border-0 hover:bg-muted/30">
                    <td className="px-5 py-3">
                      <Link href={`/ipam/${s.id}`} className="block">
                        <span className="font-mono font-medium text-foreground">{s.cidr}</span>
                        <span className="block text-xs text-muted-foreground">{[s.name, s.vlan ? `VLAN ${s.vlan}` : null, s.location].filter(Boolean).join(' · ') || '—'}</span>
                        <span className="block text-[11px] text-muted-foreground">{s.scanEnabled ? `Scanned every ${s.scanEveryHours} h${s.lastScanAt ? ` · last ${ago(s.lastScanAt)}` : ' · not yet'}` : 'Not scanned'}</span>
                      </Link>
                    </td>
                    <td className="px-3 py-3 text-muted-foreground">{s.purpose ? PURPOSE[s.purpose] ?? s.purpose : '—'}</td>
                    <td className="px-3 py-3">
                      <div className="w-40 space-y-1">
                        <span className="text-xs tabular-nums">{s.percent}%</span>
                        <UsageBar percent={s.percent} />
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {s.assigned}
                      {s.seenOnly > 0 && <span className="block text-[11px] text-amber-400">+{s.seenOnly} on servers, not recorded</span>}
                      {s.unknown > 0 && <span className="block text-[11px] text-rose-400">+{s.unknown} answering, no server</span>}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{s.reserved}</td>
                    <td className="px-3 py-3 text-right font-medium tabular-nums text-emerald-400">{s.free}</td>
                    <td className="pr-4">
                      <Link href={`/ipam/${s.id}`} aria-label={`Open ${s.cidr}`}>
                        <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
      {!!data?.length && (
        <p className="text-xs text-muted-foreground">
          {total.free} of {total.usable} usable addresses free across {data.length} subnet{data.length === 1 ? '' : 's'}.
        </p>
      )}

      <NewSubnet open={adding} onOpenChange={setAdding} />
    </div>
  );
}

function NewSubnet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const blank = { cidr: '', name: '', vlan: '', gateway: '', purpose: 'public', location: '', scanEnabled: true, scanEveryHours: '6', autoImport: true };
  const [f, setF] = useState(blank);
  const { data: locations } = useQuery({ queryKey: ['location-names'], queryFn: () => apiGet<Array<{ name: string }>>('/locations/names'), enabled: open });
  const create = useMutation({
    mutationFn: () =>
      apiPost<{ id: string }>('/ipam/subnets', {
        cidr: f.cidr.trim(),
        name: f.name,
        gateway: f.gateway,
        purpose: f.purpose || null,
        location: f.location,
        vlan: f.vlan ? Number(f.vlan) : null,
        scanEnabled: f.scanEnabled,
        scanEveryHours: Number(f.scanEveryHours),
        autoImport: f.autoImport,
      }),
    onSuccess: () => {
      toast.success('Subnet added');
      qc.invalidateQueries({ queryKey: ['subnets'] });
      setF(blank);
      onOpenChange(false);
    },
    onError: (e) => toast.error(errText(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="New subnet">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (f.cidr.trim()) create.mutate();
        }}
      >
        <Field id="sn-cidr" label="Block" hint="Network and prefix, e.g. 163.227.190.0/24 or 10.12.12.0/24">
          <input id="sn-cidr" value={f.cidr} onChange={set('cidr')} className={`${inputCls} font-mono`} placeholder="163.227.190.0/24" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field id="sn-name" label="Name">
            <input id="sn-name" value={f.name} onChange={set('name')} className={inputCls} placeholder="Yotta public" />
          </Field>
          <Field id="sn-gw" label="Gateway">
            <input id="sn-gw" value={f.gateway} onChange={set('gateway')} className={`${inputCls} font-mono`} placeholder="163.227.190.1" />
          </Field>
          <Field id="sn-purpose" label="Use">
            <select id="sn-purpose" value={f.purpose} onChange={set('purpose')} className={inputCls}>
              {Object.entries(PURPOSE).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field id="sn-vlan" label="VLAN (optional)">
            <input id="sn-vlan" type="number" min={1} max={4094} value={f.vlan} onChange={set('vlan')} className={inputCls} />
          </Field>
        </div>
        <Field id="sn-loc" label="Location (optional)">
          <select id="sn-loc" value={f.location} onChange={set('location')} className={inputCls}>
            <option value="">—</option>
            {(locations ?? []).map((l) => (
              <option key={l.name} value={l.name}>
                {l.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-sm">
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={f.scanEnabled} onChange={(e) => setF({ ...f, scanEnabled: e.target.checked })} className="mt-0.5 accent-primary" />
            <span>
              Scan this block automatically
              <span className="block text-xs text-muted-foreground">A private block is scanned through the DC agent whose networks include it; a public one from IronWatch. What answers is classified by its management service (Redfish, IPMI), not by open ports alone.</span>
            </span>
          </label>
          {f.scanEnabled && (
            <div className="grid grid-cols-2 gap-3 pl-6">
              <Field id="sn-every" label="Every">
                <select id="sn-every" value={f.scanEveryHours} onChange={(e) => setF({ ...f, scanEveryHours: e.target.value })} className={inputCls}>
                  <option value="1">hour</option>
                  <option value="6">6 hours</option>
                  <option value="24">day</option>
                  <option value="168">week</option>
                </select>
              </Field>
              <label className="flex items-start gap-2 pt-6">
                <input type="checkbox" checked={f.autoImport} onChange={(e) => setF({ ...f, autoImport: e.target.checked })} className="mt-0.5 accent-primary" />
                <span>
                  Add found devices to Servers
                  <span className="block text-xs text-muted-foreground">as &quot;discovered&quot;, for a person to complete</span>
                </span>
              </label>
            </div>
          )}
        </div>
        <button type="submit" disabled={!f.cidr.trim() || create.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Add subnet
        </button>
      </form>
    </Modal>
  );
}
