'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import { ArrowLeft, Ban, CirclePlay, Loader2, PauseCircle, Server } from 'lucide-react';
import { apiGet, apiPost } from '@/lib/api';
import { cn } from '@/lib/utils';
import { errText, Field, inputCls, Modal, useIsAdmin } from '@/components/locations/locations-shared';
import { money, ServerPicker, ServiceRow, StatusPill, TYPE_LABEL } from '@/components/services/services-shared';

const EVENT: Record<string, string> = {
  CREATED: 'Order created',
  ACTIVATED: 'Activated',
  SUSPENDED: 'Suspended',
  UNSUSPENDED: 'Unsuspended',
  TERMINATED: 'Ended',
  SERVERS_CHANGED: 'Servers changed',
  UPDATED: 'Details changed',
};
const EVENT_DOT: Record<string, string> = { SUSPENDED: 'bg-amber-500', TERMINATED: 'bg-red-500', UNSUSPENDED: 'bg-emerald-500', ACTIVATED: 'bg-emerald-500', CREATED: 'bg-primary' };

export default function ServicePage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const admin = useIsAdmin();
  const [suspending, setSuspending] = useState(false);
  const [editingServers, setEditingServers] = useState(false);
  const { data: s, isLoading, isError } = useQuery({ queryKey: ['service', id], queryFn: () => apiGet<ServiceRow>(`/services/${id}`) });
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => apiPost<ServiceRow>(`/services/${id}/${path}`, body),
    onSuccess: (_r, v) => {
      toast.success({ unsuspend: s?.status === 'PENDING' ? 'Order activated' : 'Suspension lifted', terminate: 'Order ended; servers taken back', suspend: 'Order suspended', servers: 'Servers saved' }[v.path] ?? 'Saved');
      qc.invalidateQueries({ queryKey: ['service', id] });
      qc.invalidateQueries({ queryKey: ['services'] });
      setSuspending(false);
      setEditingServers(false);
    },
    onError: (e) => toast.error(errText(e)),
  });

  if (isLoading) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>;
  if (isError || !s) return <p className="text-sm text-muted-foreground">This order could not be found.</p>;
  const open = s.status !== 'TERMINATED';

  return (
    <div className="space-y-6">
      <Link href="/services" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Orders
      </Link>

      <section className="rounded-2xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight">Order #{s.number}</h1>
              <StatusPill status={s.status} />
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              {s.name ?? TYPE_LABEL[s.type]} for <span className="text-foreground">{s.customer.name}</span>
              {s.externalRef ? ` · billing #${s.externalRef}` : ''}
            </p>
            {s.status === 'SUSPENDED' && <p className="mt-2 text-sm text-amber-300">Suspended {s.suspendedAt ? formatDistanceToNow(new Date(s.suspendedAt), { addSuffix: true }) : ''}: {s.suspendReason}</p>}
          </div>
          {admin && open && (
            <div className="flex flex-wrap gap-2">
              {s.status === 'ACTIVE' ? (
                <button onClick={() => setSuspending(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 px-3 py-2 text-sm text-amber-300 hover:bg-amber-500/10">
                  <PauseCircle className="h-4 w-4" /> Suspend
                </button>
              ) : (
                <button onClick={() => act.mutate({ path: 'unsuspend' })} disabled={act.isPending} className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground">
                  <CirclePlay className="h-4 w-4" /> {s.status === 'PENDING' ? 'Activate' : 'Lift suspension'}
                </button>
              )}
              <button
                onClick={() => confirm(`End order #${s.number}? Its ${s.assets.length} server(s) are taken back from ${s.customer.name}. Servers are not powered off.`) && act.mutate({ path: 'terminate', body: {} })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-red-400 hover:bg-red-500/10"
              >
                <Ban className="h-4 w-4" /> End order
              </button>
            </div>
          )}
        </div>
        <dl className="mt-5 grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
          <Item label="Type" value={TYPE_LABEL[s.type]} />
          <Item label="Price" value={money(s.price, s.currency, s.billingCycle)} />
          <Item label="Started" value={format(new Date(s.startedAt), 'd MMM yyyy')} />
          <Item label={s.terminatedAt ? 'Ended' : 'Customer'} value={s.terminatedAt ? format(new Date(s.terminatedAt), 'd MMM yyyy') : s.customer.name} />
          {s.type === 'COLOCATION' && (
            <>
              <Item label="Location" value={[s.coloLocation, s.coloRack && `rack ${s.coloRack}`].filter(Boolean).join(' · ') || '—'} />
              <Item label="Space" value={s.coloUnits ? `${s.coloUnits} U` : '—'} />
              <Item label="Power" value={s.coloPowerKw ? `${s.coloPowerKw} kW` : '—'} />
            </>
          )}
        </dl>
        {s.notes && <p className="mt-4 whitespace-pre-wrap text-sm text-muted-foreground">{s.notes}</p>}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-border bg-card p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Server className="h-4 w-4 text-primary" /> Servers ({s.assets.length})
            </h2>
            {admin && open && s.type !== 'COLOCATION' && (
              <button onClick={() => setEditingServers(true)} className="rounded-lg border border-border px-2.5 py-1 text-xs hover:bg-muted">
                Change
              </button>
            )}
          </div>
          {!s.assets.length ? (
            <p className="text-sm text-muted-foreground">{open ? 'No servers in this order.' : 'The servers were taken back when the order ended.'}</p>
          ) : (
            <ul className="divide-y divide-border/60">
              {s.assets.map((a) => (
                <li key={a.id}>
                  <Link href={`/assets/${a.id}`} className="flex items-center gap-3 py-2 text-sm hover:text-primary">
                    <span className={cn('h-2 w-2 rounded-full', a.status === 'ONLINE' ? 'bg-emerald-500' : a.status === 'OFFLINE' ? 'bg-slate-500' : 'bg-amber-500')} />
                    <span className="flex-1 font-medium">{a.hostname}</span>
                    <span className="font-mono text-xs text-muted-foreground">{a.ipAddress}</span>
                    {a.suspendedAt && <span className="text-xs text-amber-300">suspended</span>}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-border bg-card p-5">
          <h2 className="mb-3 text-sm font-semibold">History</h2>
          <ol className="space-y-3 border-l border-border pl-4">
            {(s.events ?? []).map((e) => (
              <li key={e.id} className="relative text-sm">
                <span className={cn('absolute -left-[21px] top-1.5 h-2 w-2 rounded-full', EVENT_DOT[e.action] ?? 'bg-muted-foreground')} />
                <p>
                  <span className="font-medium">{EVENT[e.action] ?? e.action}</span>
                  {e.note && <span className="text-muted-foreground"> · {e.note}</span>}
                </p>
                <p className="text-xs text-muted-foreground">
                  {e.actor ?? 'System'} · {format(new Date(e.createdAt), 'd MMM yyyy, HH:mm')}
                </p>
              </li>
            ))}
          </ol>
        </section>
      </div>

      {suspending && <SuspendDialog onClose={() => setSuspending(false)} busy={act.isPending} onConfirm={(reason) => act.mutate({ path: 'suspend', body: { reason } })} />}
      {editingServers && <ServersDialog service={s} busy={act.isPending} onClose={() => setEditingServers(false)} onSave={(assetIds) => act.mutate({ path: 'servers', body: { assetIds } })} />}
    </div>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-background/40 p-3">
      <dt className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-medium">{value}</dd>
    </div>
  );
}

function SuspendDialog({ onClose, onConfirm, busy }: { onClose: () => void; onConfirm: (reason: string) => void; busy: boolean }) {
  const [reason, setReason] = useState('');
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Suspend order">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm(reason);
        }}
      >
        <p className="text-sm text-muted-foreground">The customer keeps seeing the servers but cannot power them or open the console; open consoles end now. Servers are not switched off.</p>
        <Field id="sus-reason" label="Reason (shown to the customer)">
          <input id="sus-reason" value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="Invoice #1234 unpaid" maxLength={200} />
        </Field>
        <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-black disabled:opacity-50">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Suspend
        </button>
      </form>
    </Modal>
  );
}

function ServersDialog({ service, onClose, onSave, busy }: { service: ServiceRow; onClose: () => void; onSave: (ids: string[]) => void; busy: boolean }) {
  const [ids, setIds] = useState(service.assets.map((a) => a.id));
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`Servers of order #${service.number}`}>
      <div className="space-y-3">
        <ServerPicker value={ids} onChange={setIds} customerId={service.customer.id} serviceId={service.id} />
        <p className="text-xs text-muted-foreground">Servers you untick go back to having no customer.</p>
        <button onClick={() => onSave(ids)} disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save
        </button>
      </div>
    </Modal>
  );
}
