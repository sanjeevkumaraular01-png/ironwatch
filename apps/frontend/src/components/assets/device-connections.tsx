'use client';

import { useState } from 'react';
import Link from 'next/link';
import * as Dialog from '@radix-ui/react-dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { Loader2, Plus, X, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import { SwitchConnections } from '@/components/assets/switch-ports';
import { INVENTORY_STATUS } from '@/components/assets/add-device-wizard';

interface Conn {
  id: string;
  kind: 'SWITCH' | 'PDU';
  targetId: string;
  targetName: string | null;
  port: string;
  localPort: string | null;
  status: string | null;
  speedMbps: number | null;
}

const reason = (err: unknown) => {
  const d = err instanceof AxiosError ? (err.response?.data as { message?: string | string[] } | undefined) : undefined;
  return (Array.isArray(d?.message) ? d?.message[0] : d?.message) ?? 'failed';
};

/** Switch ports and PDU outlets of a server: recorded by hand, plus those the switches see over LLDP. */
export function DeviceConnections({ assetId }: { assetId: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ['connections', assetId], queryFn: () => apiGet<Conn[]>(`/onboarding/assets/${assetId}/connections`), retry: false });
  const remove = useMutation({
    mutationFn: (id: string) => apiDelete(`/onboarding/connections/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['connections', assetId] }),
    onError: (e) => toast.error(reason(e)),
  });
  const conns = data ?? [];
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {conns.map((c) => (
        <span key={c.id} className="group flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 font-mono text-xs" title={c.localPort ? `Server port ${c.localPort}` : undefined}>
          {c.kind === 'SWITCH' ? (
            <span className={`h-1.5 w-1.5 rounded-full ${c.status === 'up' ? 'bg-emerald-500' : c.status ? 'bg-red-500' : 'bg-muted-foreground/40'}`} />
          ) : (
            <Zap className="h-3 w-3 text-amber-500" />
          )}
          <Link href={`/assets/${c.targetId}${c.kind === 'SWITCH' ? '?tab=ports' : ''}`} className="hover:text-primary">
            {c.targetName ?? (c.kind === 'SWITCH' ? 'switch' : 'PDU')} {c.kind === 'PDU' ? `outlet ${c.port}` : c.port}
          </Link>
          <button onClick={() => confirm('Remove this connection?') && remove.mutate(c.id)} aria-label="Remove connection" className="text-muted-foreground opacity-0 hover:text-red-500 group-hover:opacity-100">
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      <SwitchConnections assetId={assetId} hideEmpty={conns.length > 0} />
      <button onClick={() => setOpen(true)} className="flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground">
        <Plus className="h-3 w-3" /> Connect
      </button>
      <ConnectDialog assetId={assetId} open={open} onOpenChange={setOpen} />
    </span>
  );
}

function ConnectDialog({ assetId, open, onOpenChange }: { assetId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<'SWITCH' | 'PDU'>('SWITCH');
  const [targetId, setTargetId] = useState('');
  const [port, setPort] = useState('');
  const { data: targets } = useQuery({
    queryKey: ['assets', { type: kind, connect: true }],
    queryFn: () => apiGet<{ items: Array<{ id: string; hostname: string | null; ipAddress: string | null }> }>('/assets', { type: kind, limit: 100 }),
    enabled: open,
  });
  const { data: sw } = useQuery({
    queryKey: ['switch', targetId],
    queryFn: () => apiGet<{ state: { ports: Array<{ name: string; status: string }> | null } | null }>(`/switches/${targetId}`),
    enabled: open && kind === 'SWITCH' && !!targetId,
    retry: false,
  });
  const save = useMutation({
    mutationFn: () => apiPost(`/onboarding/assets/${assetId}/connections`, { kind, targetId, port }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['connections', assetId] });
      toast.success('Connection saved');
      onOpenChange(false);
      setTargetId('');
      setPort('');
    },
    onError: (e) => toast.error(reason(e)),
  });
  const cls = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm';
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-background/60 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 space-y-4 rounded-xl border border-border bg-card p-5 shadow-xl">
          <Dialog.Title className="font-semibold text-foreground">Record a connection</Dialog.Title>
          <div className="flex gap-2">
            {(['SWITCH', 'PDU'] as const).map((k) => (
              <button key={k} onClick={() => { setKind(k); setTargetId(''); setPort(''); }} className={`flex-1 rounded-lg border px-3 py-2 text-sm ${kind === k ? 'border-primary bg-primary/10 text-primary' : 'border-border'}`}>
                {k === 'SWITCH' ? 'Switch port' : 'PDU outlet'}
              </button>
            ))}
          </div>
          <label htmlFor="conn-target" className="block space-y-1 text-sm">
            <span className="font-medium">{kind === 'SWITCH' ? 'Switch' : 'PDU'}</span>
            <select id="conn-target" value={targetId} onChange={(e) => setTargetId(e.target.value)} className={cls}>
              <option value="">Choose…</option>
              {targets?.items.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.hostname ?? t.ipAddress ?? t.id}
                </option>
              ))}
            </select>
            {!targets?.items.length && <span className="block text-xs text-muted-foreground">No {kind === 'SWITCH' ? 'switch' : 'PDU'} in IronWatch yet: add it as a device first.</span>}
          </label>
          <label htmlFor="conn-port" className="block space-y-1 text-sm">
            <span className="font-medium">{kind === 'SWITCH' ? 'Port' : 'Outlet'}</span>
            <input id="conn-port" list="conn-ports" value={port} onChange={(e) => setPort(e.target.value)} placeholder={kind === 'SWITCH' ? 'Ethernet12/1' : '7'} className={`${cls} font-mono`} />
            <datalist id="conn-ports">
              {(sw?.state?.ports ?? []).map((p) => (
                <option key={p.name} value={p.name}>
                  {p.status}
                </option>
              ))}
            </datalist>
          </label>
          <div className="flex justify-end gap-2">
            <Dialog.Close className="rounded-lg border border-border px-4 py-2 text-sm hover:bg-accent">Cancel</Dialog.Close>
            <button onClick={() => save.mutate()} disabled={!targetId || !port.trim() || save.isPending} className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
              {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Save
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Stock status of a device (Available / In use / …), changeable in place. */
export function InventoryStatusField({ assetId, value }: { assetId: string; value: string | null | undefined }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (v: string) => apiPatch(`/assets/${assetId}`, { inventoryStatus: v || null }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['asset', assetId] }),
    onError: (e) => toast.error(reason(e)),
  });
  const current = INVENTORY_STATUS.find((s) => s.value === value);
  return (
    <span className="flex items-center gap-2">
      <span className={`h-2 w-2 rounded-full ${current?.dot ?? 'bg-muted-foreground/30'}`} />
      <select
        id="asset-inventory-status"
        aria-label="Inventory status"
        value={value ?? ''}
        disabled={save.isPending}
        onChange={(e) => save.mutate(e.target.value)}
        className="w-full rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground"
      >
        <option value="">Not set</option>
        {INVENTORY_STATUS.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
    </span>
  );
}
