'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Dialog from '@radix-ui/react-dialog';
import { AxiosError } from 'axios';
import { format, formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import { Building2, Check, Copy, KeyRound, Loader2, Plus, Server, ShieldCheck, Trash2, UserPlus, X } from 'lucide-react';
import { api, apiGet, apiPatch, apiPost } from '@/lib/api';
import { cn } from '@/lib/utils';

interface CustomerRow {
  id: string;
  name: string;
  externalRef: string | null;
  email: string | null;
  permissions: string[];
  isActive: boolean;
  _count: { assets: number; members: number };
}
interface CustomerDetail extends Omit<CustomerRow, '_count'> {
  notes: string | null;
  assets: Array<{ id: string; hostname: string; ipAddress: string | null; status: string; vendor: string | null; model: string | null }>;
  members: Array<{ id: string; isActive: boolean; user: { id: string; email: string; username: string; lastLoginAt: string | null; mfaEnabled: boolean } }>;
}

const PERMS: Array<{ key: string; label: string; hint: string }> = [
  { key: 'hardware', label: 'See hardware', hint: 'CPU, memory and storage' },
  { key: 'power', label: 'Power control', hint: 'Power on, off and restart' },
  { key: 'kvm', label: 'Console', hint: '5-minute console in the browser' },
];

const errText = (e: unknown) => {
  const m = e instanceof AxiosError ? (e.response?.data as { message?: string | string[] } | undefined)?.message ?? e.message : String(e);
  return Array.isArray(m) ? m.join(', ') : m;
};

export default function CustomersPage() {
  const qc = useQueryClient();
  const { data: customers, isLoading } = useQuery({ queryKey: ['customers'], queryFn: () => apiGet<CustomerRow[]>('/customers') });
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const active = selected ?? customers?.[0]?.id ?? null;

  return (
    <div className="mx-auto max-w-[1500px] space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Customer portal</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight">Customers</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Give each client a login that shows only their own servers. You choose what they may do: see hardware, power on/off and restart, open
            the console. Everything they do is in the audit log.
          </p>
        </div>
        <button onClick={() => setCreating(true)} className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground glow">
          <Plus className="h-4 w-4" /> New customer
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <section className="rounded-2xl border border-border bg-card p-2">
          {isLoading ? (
            <div className="h-40 animate-pulse rounded-xl bg-muted" />
          ) : !customers?.length ? (
            <p className="p-6 text-center text-sm text-muted-foreground">No customers yet.</p>
          ) : (
            <ul className="space-y-1">
              {customers.map((c) => (
                <li key={c.id}>
                  <button
                    onClick={() => setSelected(c.id)}
                    className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors', active === c.id ? 'bg-primary/10' : 'hover:bg-accent/50')}
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-sm font-bold text-primary">{c.name.slice(0, 2).toUpperCase()}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-foreground">{c.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {c._count.assets} server{c._count.assets === 1 ? '' : 's'} · {c._count.members} login{c._count.members === 1 ? '' : 's'}
                        {!c.isActive && ' · off'}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {active ? <CustomerPanel key={active} id={active} onDeleted={() => setSelected(null)} /> : <div />}
      </div>

      <CreateCustomer
        open={creating}
        onOpenChange={setCreating}
        onCreated={(id) => {
          qc.invalidateQueries({ queryKey: ['customers'] });
          setSelected(id);
        }}
      />
    </div>
  );
}

function CustomerPanel({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const qc = useQueryClient();
  const { data: c } = useQuery({ queryKey: ['customer', id], queryFn: () => apiGet<CustomerDetail>(`/customers/${id}`) });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['customer', id] });
    qc.invalidateQueries({ queryKey: ['customers'] });
  };
  const update = useMutation({
    mutationFn: (body: Partial<CustomerDetail>) => apiPatch(`/customers/${id}`, body),
    onSuccess: () => {
      refresh();
      toast.success('Saved');
    },
    onError: (e) => toast.error(errText(e)),
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/customers/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customers'] });
      onDeleted();
      toast.success('Customer deleted');
    },
    onError: (e) => toast.error(errText(e)),
  });
  const unassign = useMutation({
    mutationFn: (assetId: string) => apiPost(`/customers/${id}/servers`, { assetIds: [assetId], assign: false }),
    onSuccess: refresh,
  });
  const removeUser = useMutation({
    mutationFn: (userId: string) => api.delete(`/customers/${id}/users/${userId}`),
    onSuccess: () => {
      refresh();
      toast.success('Portal login removed and signed out');
    },
  });
  const [adding, setAdding] = useState(false);
  const [inviting, setInviting] = useState(false);

  if (!c) return <div className="h-80 animate-pulse rounded-2xl border border-border bg-card" />;
  const toggle = (perm: string) => update.mutate({ permissions: c.permissions.includes(perm) ? c.permissions.filter((p) => p !== perm) : [...c.permissions, perm] });

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-semibold">
              <Building2 className="h-5 w-5 text-primary" /> {c.name}
            </h2>
            <p className="text-xs text-muted-foreground">
              {[c.email, c.externalRef && `Billing id ${c.externalRef}`].filter(Boolean).join(' · ') || 'No contact details'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor={`active-${id}`} className="flex items-center gap-2 text-sm">
              <input id={`active-${id}`} type="checkbox" checked={c.isActive} onChange={(e) => update.mutate({ isActive: e.target.checked })} className="accent-primary" />
              Portal access on
            </label>
            <button
              onClick={() => confirm(`Delete ${c.name}? Their servers stay, but their portal logins stop working.`) && remove.mutate()}
              className="rounded-lg p-2 text-muted-foreground hover:bg-red-500/10 hover:text-red-400"
              aria-label="Delete customer"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="mt-4 grid gap-2 sm:grid-cols-3">
          {PERMS.map((p) => {
            const on = c.permissions.includes(p.key);
            return (
              <button
                key={p.key}
                onClick={() => toggle(p.key)}
                className={cn('flex items-start gap-3 rounded-xl border p-3 text-left transition-colors', on ? 'border-primary/40 bg-primary/[0.07]' : 'border-border hover:border-primary/30')}
              >
                <span className={cn('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border', on ? 'border-primary bg-primary text-primary-foreground' : 'border-border')}>
                  {on && <Check className="h-3.5 w-3.5" />}
                </span>
                <span>
                  <span className="block text-sm font-medium">{p.label}</span>
                  <span className="block text-xs text-muted-foreground">{p.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">Customers can never see BMC addresses or logins, change settings, or reach other customers&apos; servers.</p>
      </section>

      <section className="rounded-2xl border border-border bg-card p-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <Server className="h-4 w-4 text-primary" /> Servers ({c.assets.length})
          </h3>
          <button onClick={() => setAdding(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:border-primary/40">
            <Plus className="h-4 w-4" /> Add servers
          </button>
        </div>
        {c.assets.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">No servers yet.</p>
        ) : (
          <ul className="divide-y divide-border/70">
            {c.assets.map((a) => (
              <li key={a.id} className="flex items-center gap-3 py-2 text-sm">
                <Link href={`/assets/${a.id}`} className="min-w-0 flex-1 truncate font-medium hover:text-primary">
                  {a.hostname}
                </Link>
                <span className="hidden truncate text-xs text-muted-foreground sm:block">{[a.vendor, a.model].filter(Boolean).join(' ')}</span>
                <span className="font-mono text-xs text-muted-foreground">{a.ipAddress}</span>
                <button onClick={() => unassign.mutate(a.id)} className="rounded p-1 text-muted-foreground hover:text-red-400" aria-label={`Remove ${a.hostname} from ${c.name}`}>
                  <X className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-border bg-card p-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            <KeyRound className="h-4 w-4 text-primary" /> Portal logins ({c.members.length})
          </h3>
          <button onClick={() => setInviting(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:border-primary/40">
            <UserPlus className="h-4 w-4" /> New login
          </button>
        </div>
        {c.members.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">No portal logins yet.</p>
        ) : (
          <ul className="divide-y divide-border/70">
            {c.members.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{m.user.email}</span>
                  <span className="text-xs text-muted-foreground">
                    {m.user.lastLoginAt ? `last signed in ${formatDistanceToNow(new Date(m.user.lastLoginAt), { addSuffix: true })}` : 'never signed in'}
                    {!m.isActive && ' · disabled'}
                  </span>
                </span>
                {m.user.mfaEnabled && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-400">
                    <ShieldCheck className="h-3 w-3" /> 2-step
                  </span>
                )}
                <button onClick={() => confirm(`Remove ${m.user.email}? They are signed out at once.`) && removeUser.mutate(m.user.id)} className="rounded p-1 text-muted-foreground hover:text-red-400" aria-label={`Remove ${m.user.email}`}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <AddServers open={adding} onOpenChange={setAdding} customer={c} onDone={refresh} />
      <NewLogin open={inviting} onOpenChange={setInviting} customer={c} onDone={refresh} />
    </div>
  );
}

function Shell({ open, onOpenChange, title, children }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; children: React.ReactNode }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-background/70 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-border bg-popover p-6 shadow-2xl">
          <div className="mb-4 flex items-center justify-between">
            <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
            <Dialog.Close className="rounded-md p-1 text-muted-foreground hover:bg-accent" aria-label="Close">
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const inputCls = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none';

function CreateCustomer({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (id: string) => void }) {
  const [f, setF] = useState({ name: '', email: '', externalRef: '' });
  const create = useMutation({
    mutationFn: () => apiPost<{ id: string }>('/customers', { name: f.name, email: f.email || undefined, externalRef: f.externalRef || undefined, permissions: ['view', 'hardware', 'power', 'kvm'] }),
    onSuccess: (c) => {
      onCreated(c.id);
      onOpenChange(false);
      setF({ name: '', email: '', externalRef: '' });
      toast.success('Customer created');
    },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <Shell open={open} onOpenChange={onOpenChange} title="New customer">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (f.name.trim()) create.mutate();
        }}
      >
        <label htmlFor="cust-name" className="block space-y-1 text-sm">
          <span className="text-muted-foreground">Company or person</span>
          <input id="cust-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={inputCls} placeholder="Acme Hosting Pvt Ltd" />
        </label>
        <label htmlFor="cust-email" className="block space-y-1 text-sm">
          <span className="text-muted-foreground">Contact email (optional)</span>
          <input id="cust-email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} className={inputCls} />
        </label>
        <label htmlFor="cust-ref" className="block space-y-1 text-sm">
          <span className="text-muted-foreground">Billing / WHMCS client id (optional)</span>
          <input id="cust-ref" value={f.externalRef} onChange={(e) => setF({ ...f, externalRef: e.target.value })} className={inputCls} />
        </label>
        <button type="submit" disabled={!f.name.trim() || create.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Create
        </button>
      </form>
    </Shell>
  );
}

function AddServers({ open, onOpenChange, customer, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; customer: CustomerDetail; onDone: () => void }) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const { data } = useQuery({
    queryKey: ['assets-picker', q],
    queryFn: () => apiGet<{ items: Array<{ id: string; hostname: string; ipAddress: string | null; customerId?: string | null }> }>('/assets', { search: q || undefined, limit: 50 }),
    enabled: open,
  });
  const have = useMemo(() => new Set(customer.assets.map((a) => a.id)), [customer.assets]);
  const assign = useMutation({
    mutationFn: () => apiPost<{ updated: number }>(`/customers/${customer.id}/servers`, { assetIds: picked, assign: true }),
    onSuccess: (r) => {
      onDone();
      onOpenChange(false);
      setPicked([]);
      toast.success(`${r.updated} server${r.updated === 1 ? '' : 's'} given to ${customer.name}`);
    },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <Shell open={open} onOpenChange={onOpenChange} title={`Add servers to ${customer.name}`}>
      <input id="srv-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, IP, serial…" className={inputCls} />
      <ul className="mt-3 max-h-72 divide-y divide-border/70 overflow-y-auto">
        {(data?.items ?? [])
          .filter((a) => !have.has(a.id))
          .map((a) => {
            const on = picked.includes(a.id);
            const other = a.customerId && a.customerId !== customer.id;
            return (
              <li key={a.id}>
                <label htmlFor={`pick-${a.id}`} className="flex cursor-pointer items-center gap-3 py-2 text-sm">
                  <input id={`pick-${a.id}`} type="checkbox" checked={on} onChange={() => setPicked(on ? picked.filter((x) => x !== a.id) : [...picked, a.id])} className="accent-primary" />
                  <span className="flex-1 truncate">{a.hostname}</span>
                  {other && <span className="text-xs text-amber-400">moves from another customer</span>}
                  <span className="font-mono text-xs text-muted-foreground">{a.ipAddress}</span>
                </label>
              </li>
            );
          })}
      </ul>
      <button onClick={() => assign.mutate()} disabled={!picked.length || assign.isPending} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
        {assign.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Add {picked.length || ''} server{picked.length === 1 ? '' : 's'}
      </button>
    </Shell>
  );
}

function NewLogin({ open, onOpenChange, customer, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; customer: CustomerDetail; onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [result, setResult] = useState<{ email: string; password: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const create = useMutation({
    mutationFn: () => apiPost<{ user: { email: string }; password: string }>(`/customers/${customer.id}/users`, { email }),
    onSuccess: (r) => {
      setResult({ email: r.user.email, password: r.password });
      setCopied(false);
      onDone();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setResult(null);
      setEmail('');
    }
  };
  const url = typeof window !== 'undefined' ? `${window.location.origin}/login` : '/login';
  const message = result ? `Your server portal login\nURL: ${url}\nEmail: ${result.email}\nPassword: ${result.password}\n\nPlease change the password after your first sign-in (Account & security).` : '';
  return (
    <Shell open={open} onOpenChange={close} title={`New portal login for ${customer.name}`}>
      {result ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Send these details to the customer now. The password is shown only once and is not stored readable.</p>
          <pre className="whitespace-pre-wrap rounded-lg border border-border bg-background p-3 font-mono text-xs">{message}</pre>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => void navigator.clipboard.writeText(message).then(() => setCopied(true))}
              className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied ? 'Copied' : 'Copy'}
            </button>
            <a className="inline-flex items-center rounded-lg border border-border px-3 py-2 text-sm" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
              WhatsApp
            </a>
            <a className="inline-flex items-center rounded-lg border border-border px-3 py-2 text-sm" href={`mailto:${result.email}?subject=${encodeURIComponent('Your server portal login')}&body=${encodeURIComponent(message)}`}>
              Email
            </a>
          </div>
          <p className="text-xs text-muted-foreground">Created {format(new Date(), 'dd MMM yyyy, HH:mm')}</p>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (email) create.mutate();
          }}
        >
          <label htmlFor="login-email" className="block space-y-1 text-sm">
            <span className="text-muted-foreground">Customer&apos;s email</span>
            <input id="login-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} placeholder="it@customer.com" />
          </label>
          <p className="text-xs text-muted-foreground">IronWatch creates a strong 16-character password. The customer should change it and can turn on 2-step login.</p>
          <button type="submit" disabled={!email || create.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
            {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Create login
          </button>
        </form>
      )}
    </Shell>
  );
}
