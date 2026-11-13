'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ChevronDown, ChevronRight, CornerDownRight, Loader2, Network, Plus } from 'lucide-react';
import { apiGet } from '@/lib/api';
import { cn } from '@/lib/utils';
import { UsageBar, useIsAdmin } from '@/components/locations/locations-shared';
import { ago, IpamTabs, PURPOSE } from '@/components/ipam/ipam-shared';
import { NewSubnet } from '@/components/ipam/new-subnet';

interface SubnetRow {
  id: string;
  cidr: string;
  name: string | null;
  vlan: number | null;
  gateway: string | null;
  purpose: string | null;
  location: string | null;
  parentId: string | null;
  usable: number;
  assigned: number;
  reserved: number;
  seenOnly: number;
  /** Answers on the network (ARP) with no server in IronWatch */
  unknown: number;
  free: number;
  percent: number;
  /** Direct child blocks, and how much of this block they cover */
  children: number;
  childrenPercent: number;
  scanEnabled: boolean;
  scanEveryHours: number;
  lastScanAt: string | null;
}

/** When a block has more children than this they start folded */
const FOLD_ABOVE = 12;

export default function IpamPage() {
  const admin = useIsAdmin();
  const [adding, setAdding] = useState<{ cidr?: string; parent?: SubnetRow } | null>(null);
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const { data, isLoading, isError } = useQuery({ queryKey: ['subnets'], queryFn: () => apiGet<SubnetRow[]>('/ipam/subnets') });

  // The tree: top-level blocks (no parent, or a parent that is not listed) and their children, depth first
  const rows = useMemo(() => {
    const all = data ?? [];
    const ids = new Set(all.map((s) => s.id));
    const byParent = new Map<string | null, SubnetRow[]>();
    for (const s of all) {
      const key = s.parentId && ids.has(s.parentId) ? s.parentId : null;
      byParent.set(key, [...(byParent.get(key) ?? []), s]);
    }
    const out: Array<{ s: SubnetRow; depth: number; hidden: boolean }> = [];
    const walk = (parent: string | null, depth: number, hidden: boolean) => {
      for (const s of byParent.get(parent) ?? []) {
        out.push({ s, depth, hidden });
        const kids = byParent.get(s.id) ?? [];
        const isFolded = folded[s.id] ?? kids.length > FOLD_ABOVE;
        if (kids.length) walk(s.id, depth + 1, hidden || isFolded);
      }
    };
    walk(null, 0, false);
    return out;
  }, [data, folded]);
  // Totals over top-level blocks only (a parent already counts its children)
  const total = rows.filter((r) => r.depth === 0).reduce((t, { s }) => ({ usable: t.usable + s.usable, free: t.free + s.free }), { usable: 0, free: 0 });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Network className="h-6 w-6 text-primary" /> IP addresses
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">Your IPv4 blocks, which address belongs to which server or customer, and what is still free. Addresses set on servers are recorded by themselves, and switches and DC agents report what else answers on the network, so nothing is handed out twice. A big block can be split into smaller ones; the parent counts everything inside it.</p>
        </div>
        {admin && (
          <button onClick={() => setAdding({})} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90">
            <Plus className="h-4 w-4" /> New subnet
          </button>
        )}
      </div>

      <IpamTabs />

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
                rows
                  .filter((r) => !r.hidden)
                  .map(({ s, depth }) => {
                    const isFolded = folded[s.id] ?? s.children > FOLD_ABOVE;
                    return (
                      <tr key={s.id} className={cn('group border-b border-border/60 last:border-0 hover:bg-muted/30', depth > 0 && 'bg-muted/10')}>
                        <td className="px-5 py-3">
                          <div className="flex items-start gap-1.5" style={{ paddingLeft: depth * 22 }}>
                            {s.children > 0 ? (
                              <button type="button" onClick={() => setFolded({ ...folded, [s.id]: !isFolded })} className="mt-0.5 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={isFolded ? `Show the ${s.children} blocks inside ${s.cidr}` : `Hide the blocks inside ${s.cidr}`}>
                                {isFolded ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                              </button>
                            ) : depth > 0 ? (
                              <CornerDownRight className="mt-1 h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
                            ) : (
                              <span className="w-5" />
                            )}
                            <Link href={`/ipam/${s.id}`} className="block min-w-0">
                              <span className="font-mono font-medium text-foreground">{s.cidr}</span>
                              <span className="block text-xs text-muted-foreground">{[s.name, s.vlan ? `VLAN ${s.vlan}` : null, s.location].filter(Boolean).join(' · ') || '—'}</span>
                              <span className="block text-[11px] text-muted-foreground">
                                {s.children > 0 ? `${s.children} block${s.children === 1 ? '' : 's'} inside (${s.childrenPercent}% of the range)` : s.parentId ? 'Scanned with its parent block' : s.scanEnabled ? `Scanned every ${s.scanEveryHours} h${s.lastScanAt ? ` · last ${ago(s.lastScanAt)}` : ' · not yet'}` : 'Not scanned'}
                              </span>
                            </Link>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-muted-foreground">{s.purpose ? (PURPOSE[s.purpose] ?? s.purpose) : '—'}</td>
                        <td className="px-3 py-3">
                          <div className="w-40 space-y-1">
                            <span className="text-xs tabular-nums">{s.percent}%</span>
                            <UsageBar percent={s.percent} />
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {s.assigned}
                          {s.seenOnly > 0 && <span className="block text-[11px] text-amber-400">+{s.seenOnly} on servers, not recorded</span>}
                          {s.unknown > 0 && (
                            <Link href="/ipam/unknown" className="block text-[11px] text-rose-400 hover:underline">
                              +{s.unknown} answering, no server
                            </Link>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">{s.reserved}</td>
                        <td className="px-3 py-3 text-right font-medium tabular-nums text-emerald-400">{s.free}</td>
                        <td className="pr-4">
                          <Link href={`/ipam/${s.id}`} aria-label={`Open ${s.cidr}`}>
                            <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                          </Link>
                        </td>
                      </tr>
                    );
                  })
              )}
            </tbody>
          </table>
        </div>
      </section>
      {!!data?.length && (
        <p className="text-xs text-muted-foreground">
          {total.free} of {total.usable} usable addresses free across {rows.filter((r) => r.depth === 0).length} top-level block{rows.filter((r) => r.depth === 0).length === 1 ? '' : 's'}
          {data.length > rows.filter((r) => r.depth === 0).length ? ` (${data.length} blocks in all)` : ''}.
        </p>
      )}

      <NewSubnet open={adding !== null} onOpenChange={(o) => !o && setAdding(null)} initialCidr={adding?.cidr} />
    </div>
  );
}
