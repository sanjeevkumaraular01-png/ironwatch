'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { cn } from '@/lib/utils';
import { inputCls } from '@/components/locations/locations-shared';

export interface ServiceRow {
  id: string;
  number: number;
  type: 'DEDICATED' | 'COLOCATION' | 'OTHER';
  name: string | null;
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'TERMINATED';
  externalRef: string | null;
  coloLocation: string | null;
  coloRack: string | null;
  coloUnits: number | null;
  coloPowerKw: number | null;
  price: number | null;
  currency: string | null;
  billingCycle: string | null;
  notes: string | null;
  startedAt: string;
  suspendedAt: string | null;
  suspendReason: string | null;
  terminatedAt: string | null;
  customer: { id: string; name: string; externalRef: string | null };
  assets: Array<{ id: string; hostname: string | null; ipAddress: string | null; status: string; suspendedAt: string | null }>;
  events?: Array<{ id: string; action: string; actor: string | null; note: string | null; createdAt: string }>;
}

export const STATUS_STYLE: Record<ServiceRow['status'], { label: string; cls: string }> = {
  ACTIVE: { label: 'Active', cls: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' },
  SUSPENDED: { label: 'Suspended', cls: 'border-amber-500/40 bg-amber-500/10 text-amber-300' },
  PENDING: { label: 'Pending', cls: 'border-sky-500/40 bg-sky-500/10 text-sky-300' },
  TERMINATED: { label: 'Ended', cls: 'border-slate-500/40 bg-slate-500/10 text-slate-400' },
};

export const TYPE_LABEL: Record<ServiceRow['type'], string> = { DEDICATED: 'Dedicated server', COLOCATION: 'Colocation', OTHER: 'Other' };

export function StatusPill({ status }: { status: ServiceRow['status'] }) {
  const s = STATUS_STYLE[status];
  return <span className={cn('inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold', s.cls)}>{s.label}</span>;
}

export const money = (price: number | null, currency: string | null, cycle: string | null) =>
  price == null ? '—' : `${new Intl.NumberFormat('en-IN', { style: 'currency', currency: currency || 'INR', maximumFractionDigits: 0 }).format(price)}${cycle ? ` / ${cycle.replace('ly', '').replace('-', ' ')}` : ''}`;

interface PickAsset {
  id: string;
  hostname: string;
  ipAddress: string | null;
  customerId?: string | null;
  serviceId?: string | null;
  datacenter?: string | null;
}

/** Picks servers that are free or already this customer's and in no other open service. */
export function ServerPicker({ value, onChange, customerId, serviceId }: { value: string[]; onChange: (ids: string[]) => void; customerId: string; serviceId?: string }) {
  const [q, setQ] = useState('');
  const { data } = useQuery({
    queryKey: ['service-server-pick', q],
    queryFn: () => apiGet<{ items: PickAsset[] }>('/assets', { search: q || undefined, limit: 50 }),
  });
  const items = useMemo(
    () => (data?.items ?? []).filter((a) => (!a.customerId || a.customerId === customerId) && (!a.serviceId || a.serviceId === serviceId || value.includes(a.id))),
    [data, customerId, serviceId, value],
  );
  return (
    <div className="space-y-2">
      <input id="svc-server-search" value={q} onChange={(e) => setQ(e.target.value)} className={inputCls} placeholder="Search servers by name or IP" />
      <ul className="max-h-48 space-y-0.5 overflow-y-auto rounded-lg border border-border p-1">
        {!items.length && <li className="px-2 py-1.5 text-xs text-muted-foreground">No free servers match.</li>}
        {items.map((a) => (
          <li key={a.id}>
            <label htmlFor={`svc-srv-${a.id}`} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
              <input id={`svc-srv-${a.id}`} type="checkbox" checked={value.includes(a.id)} onChange={(e) => onChange(e.target.checked ? [...value, a.id] : value.filter((x) => x !== a.id))} />
              <span className="flex-1 truncate">{a.hostname}</span>
              <span className="font-mono text-xs text-muted-foreground">{a.ipAddress}</span>
            </label>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">{value.length} selected</p>
    </div>
  );
}
