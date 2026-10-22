'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { ClipboardList, Loader2, Plus, Search } from 'lucide-react';
import { apiGet, apiPost } from '@/lib/api';
import { cn } from '@/lib/utils';
import { errText, Field, inputCls, Modal, useIsAdmin } from '@/components/locations/locations-shared';
import { money, ServerPicker, ServiceRow, StatusPill, TYPE_LABEL } from '@/components/services/services-shared';

const TABS: Array<[string, string]> = [
  ['', 'All'],
  ['ACTIVE', 'Active'],
  ['SUSPENDED', 'Suspended'],
  ['PENDING', 'Pending'],
  ['TERMINATED', 'Ended'],
];

export default function ServicesPage() {
  const admin = useIsAdmin();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const { data, isLoading, isError } = useQuery({
    queryKey: ['services', status, search],
    queryFn: () => apiGet<{ items: ServiceRow[]; counts: Record<string, number> }>('/services', { status: status || undefined, search: search || undefined }),
  });
  const counts = data?.counts ?? {};
  const all = Object.values(counts).reduce((s, n) => s + n, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <ClipboardList className="h-6 w-6 text-primary" /> Orders
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">What each customer rents: dedicated servers and colocation. Suspending an order stops power and console for the customer; ending it takes the servers back.</p>
        </div>
        {admin && (
          <button onClick={() => setAdding(true)} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90">
            <Plus className="h-4 w-4" /> New order
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-1 rounded-lg border border-border bg-card p-1" role="tablist" aria-label="Order status">
          {TABS.map(([k, label]) => (
            <button
              key={k || 'all'}
              role="tab"
              aria-selected={status === k}
              onClick={() => setStatus(k)}
              className={cn('rounded-md px-3 py-1.5 text-sm', status === k ? 'bg-primary/15 font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}
            >
              {label} <span className="tabular-nums text-xs text-muted-foreground">{k ? counts[k] ?? 0 : all}</span>
            </button>
          ))}
        </div>
        <label htmlFor="svc-search" className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input id="svc-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search #number, customer, server, billing id" className={cn(inputCls, 'pl-9')} />
        </label>
      </div>

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-5 py-3 font-medium">Order</th>
                <th className="px-3 py-3 font-medium">Customer</th>
                <th className="px-3 py-3 font-medium">Servers / space</th>
                <th className="px-3 py-3 font-medium">Status</th>
                <th className="px-3 py-3 text-right font-medium">Price</th>
                <th className="px-3 py-3 font-medium">Since</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="px-5 py-6 text-muted-foreground">
                    <Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading…
                  </td>
                </tr>
              ) : isError ? (
                <tr>
                  <td colSpan={6} className="px-5 py-6 text-muted-foreground">Orders need access to all servers; ask an administrator.</td>
                </tr>
              ) : !data?.items.length ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-muted-foreground">
                    {status || search ? 'No orders match.' : 'No orders yet. WHMCS creates them by itself, or add one here.'}
                  </td>
                </tr>
              ) : (
                data.items.map((s) => (
                  <tr key={s.id} className="border-b border-border/60 last:border-0 hover:bg-muted/30">
                    <td className="px-5 py-3">
                      <Link href={`/services/${s.id}`} className="block">
                        <span className="font-semibold text-foreground">#{s.number}</span> <span className="text-muted-foreground">{s.name ?? TYPE_LABEL[s.type]}</span>
                        {s.externalRef && <span className="block text-xs text-muted-foreground">billing #{s.externalRef}</span>}
                      </Link>
                    </td>
                    <td className="px-3 py-3">
                      <Link href="/customers" className="hover:text-primary">
                        {s.customer.name}
                      </Link>
                    </td>
                    <td className="px-3 py-3">
                      {s.type === 'COLOCATION' ? (
                        <span className="text-muted-foreground">{[s.coloLocation, s.coloRack && `rack ${s.coloRack}`, s.coloUnits && `${s.coloUnits}U`, s.coloPowerKw && `${s.coloPowerKw} kW`].filter(Boolean).join(' · ') || 'Colocation'}</span>
                      ) : !s.assets.length ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <span className="flex flex-wrap gap-1">
                          {s.assets.slice(0, 3).map((a) => (
                            <Link key={a.id} href={`/assets/${a.id}`} className="rounded-md border border-border px-1.5 py-0.5 text-xs hover:border-primary/50">
                              {a.hostname}
                            </Link>
                          ))}
                          {s.assets.length > 3 && <span className="text-xs text-muted-foreground">+{s.assets.length - 3}</span>}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <StatusPill status={s.status} />
                      {s.status === 'SUSPENDED' && s.suspendReason && <span className="block max-w-[180px] truncate text-xs text-muted-foreground">{s.suspendReason}</span>}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{money(s.price, s.currency, s.billingCycle)}</td>
                    <td className="px-3 py-3 text-muted-foreground">{format(new Date(s.startedAt), 'd MMM yyyy')}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {adding && <NewOrder onClose={() => setAdding(false)} />}
    </div>
  );
}

function NewOrder({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const [f, setF] = useState({ customerId: '', type: 'DEDICATED', name: '', status: 'ACTIVE', externalRef: '', price: '', billingCycle: 'monthly', coloLocation: '', coloRack: '', coloUnits: '', coloPowerKw: '', notes: '' });
  const [assetIds, setAssetIds] = useState<string[]>([]);
  const { data: customers } = useQuery({ queryKey: ['customers'], queryFn: () => apiGet<Array<{ id: string; name: string }>>('/customers') });
  const create = useMutation({
    mutationFn: () =>
      apiPost<ServiceRow>('/services', {
        customerId: f.customerId,
        type: f.type,
        status: f.status,
        name: f.name || null,
        externalRef: f.externalRef || null,
        price: f.price ? Number(f.price) : null,
        billingCycle: f.billingCycle || null,
        notes: f.notes || null,
        assetIds: f.type === 'COLOCATION' ? [] : assetIds,
        ...(f.type === 'COLOCATION' && { coloLocation: f.coloLocation || null, coloRack: f.coloRack || null, coloUnits: f.coloUnits ? Number(f.coloUnits) : null, coloPowerKw: f.coloPowerKw ? Number(f.coloPowerKw) : null }),
      }),
    onSuccess: (s) => {
      toast.success(`Order #${s.number} created`);
      qc.invalidateQueries({ queryKey: ['services'] });
      router.push(`/services/${s.id}`);
    },
    onError: (e) => toast.error(errText(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="New order">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (f.customerId) create.mutate();
        }}
      >
        <Field id="no-customer" label="Customer">
          <select id="no-customer" value={f.customerId} onChange={(e) => (setF({ ...f, customerId: e.target.value }), setAssetIds([]))} className={inputCls}>
            <option value="">Choose…</option>
            {(customers ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field id="no-type" label="Type">
            <select id="no-type" value={f.type} onChange={set('type')} className={inputCls}>
              <option value="DEDICATED">Dedicated server</option>
              <option value="COLOCATION">Colocation</option>
              <option value="OTHER">Other</option>
            </select>
          </Field>
          <Field id="no-status" label="Starts as">
            <select id="no-status" value={f.status} onChange={set('status')} className={inputCls}>
              <option value="ACTIVE">Active</option>
              <option value="PENDING">Pending (not handed over yet)</option>
            </select>
          </Field>
        </div>
        {f.type === 'COLOCATION' ? (
          <div className="grid grid-cols-2 gap-3">
            <Field id="no-colo-loc" label="Location">
              <input id="no-colo-loc" value={f.coloLocation} onChange={set('coloLocation')} className={inputCls} />
            </Field>
            <Field id="no-colo-rack" label="Rack">
              <input id="no-colo-rack" value={f.coloRack} onChange={set('coloRack')} className={inputCls} />
            </Field>
            <Field id="no-colo-u" label="Rack units (U)">
              <input id="no-colo-u" type="number" min={0} max={60} value={f.coloUnits} onChange={set('coloUnits')} className={inputCls} />
            </Field>
            <Field id="no-colo-kw" label="Power (kW)">
              <input id="no-colo-kw" type="number" min={0} step="0.1" value={f.coloPowerKw} onChange={set('coloPowerKw')} className={inputCls} />
            </Field>
          </div>
        ) : (
          f.customerId && (
            <div className="space-y-1 text-sm">
              <span className="text-muted-foreground">Servers</span>
              <ServerPicker value={assetIds} onChange={setAssetIds} customerId={f.customerId} />
            </div>
          )
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field id="no-price" label="Price (₹, optional)">
            <input id="no-price" type="number" min={0} value={f.price} onChange={set('price')} className={inputCls} />
          </Field>
          <Field id="no-cycle" label="Billing cycle">
            <select id="no-cycle" value={f.billingCycle} onChange={set('billingCycle')} className={inputCls}>
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="half-yearly">Half-yearly</option>
              <option value="yearly">Yearly</option>
              <option value="one-time">One-time</option>
            </select>
          </Field>
        </div>
        <Field id="no-name" label="Name (optional)">
          <input id="no-name" value={f.name} onChange={set('name')} className={inputCls} placeholder="e.g. GPU node, 2U colo" />
        </Field>
        <Field id="no-ref" label="Billing / WHMCS service id (optional)">
          <input id="no-ref" value={f.externalRef} onChange={set('externalRef')} className={inputCls} />
        </Field>
        <button type="submit" disabled={!f.customerId || create.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Create order
        </button>
      </form>
    </Modal>
  );
}
