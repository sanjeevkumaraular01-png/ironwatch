'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Dialog from '@radix-ui/react-dialog';
import { AxiosError } from 'axios';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import { Ban, Check, Copy, Download, KeyRound, Loader2, Plug, Plus, ShieldCheck, X } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '@/lib/api';
import { cn } from '@/lib/utils';

interface ApiKeyRow {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  customerId: string | null;
  allowedIps: string[];
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  createdAt: string;
}

const SCOPES: Array<{ key: string; label: string; hint: string }> = [
  { key: 'servers:read', label: 'Read servers', hint: 'List servers, status, power state and uptime' },
  { key: 'power', label: 'Power', hint: 'Power on, off and restart' },
  { key: 'console', label: 'Console links', hint: '5-minute browser console for the client' },
  { key: 'provision', label: 'Provisioning', hint: 'Assign, suspend, unsuspend and terminate servers' },
  { key: 'sso', label: 'Portal sign-in', hint: 'One-time portal links for signed-in billing clients' },
];
const WHMCS_SCOPES = SCOPES.map((s) => s.key);

const errText = (e: unknown) => {
  const m = e instanceof AxiosError ? (e.response?.data as { message?: string | string[] } | undefined)?.message ?? e.message : String(e);
  return Array.isArray(m) ? m.join(', ') : m;
};
const inputCls = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none';

export default function IntegrationsPage() {
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const { data: keys, isLoading } = useQuery({ queryKey: ['api-keys'], queryFn: () => apiGet<ApiKeyRow[]>('/api-keys') });
  const { data: customers } = useQuery({ queryKey: ['customers'], queryFn: () => apiGet<Array<{ id: string; name: string }>>('/customers'), retry: false });
  const revoke = useMutation({
    mutationFn: (id: string) => apiDelete(`/api-keys/${id}`),
    onSuccess: () => {
      toast.success('Key revoked. Anything using it stops working now.');
      qc.invalidateQueries({ queryKey: ['api-keys'] });
    },
    onError: (e) => toast.error(errText(e)),
  });
  const customerName = (id: string | null) => (id ? customers?.find((c) => c.id === id)?.name ?? 'one customer' : null);
  const apiBase = typeof window !== 'undefined' ? `${window.location.origin}/api/v1` : '/api/v1';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Plug className="h-6 w-6 text-primary" /> Integrations
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">API keys for WHMCS and your own scripts. A key works only for what you tick, and can be limited to one customer and to your billing server&apos;s IP.</p>
        </div>
        <button onClick={() => setCreating(true)} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90">
          <Plus className="h-4 w-4" /> New API key
        </button>
      </div>

      <section className="rounded-xl border border-border bg-card">
        <div className="border-b border-border px-5 py-3">
          <h2 className="text-sm font-semibold">API keys</h2>
        </div>
        {isLoading ? (
          <div className="flex items-center gap-2 p-5 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : !keys?.length ? (
          <p className="p-5 text-sm text-muted-foreground">No keys yet. Make one for WHMCS with “New API key”.</p>
        ) : (
          <ul className="divide-y divide-border">
            {keys.map((k) => {
              const expired = !!k.expiresAt && new Date(k.expiresAt) < new Date();
              const dead = !!k.revokedAt || expired;
              return (
                <li key={k.id} className={cn('flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3', dead && 'opacity-55')}>
                  <KeyRound className="h-4 w-4 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {k.name}
                      <code className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">iwk_{k.prefix}_…</code>
                      {k.revokedAt && <span className="rounded bg-red-500/10 px-1.5 py-0.5 text-[11px] text-red-400">revoked</span>}
                      {expired && !k.revokedAt && <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-400">expired</span>}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {k.scopes.map((s) => SCOPES.find((x) => x.key === s)?.label ?? s).join(' · ')}
                      {customerName(k.customerId) && ` · only ${customerName(k.customerId)}`}
                      {k.allowedIps.length > 0 && ` · from ${k.allowedIps.join(', ')}`}
                    </p>
                  </div>
                  <div className="text-right text-xs text-muted-foreground">
                    <p>{k.lastUsedAt ? `Used ${formatDistanceToNow(new Date(k.lastUsedAt), { addSuffix: true })}${k.lastUsedIp ? ` from ${k.lastUsedIp}` : ''}` : 'Never used'}</p>
                    <p>{k.expiresAt ? `Expires ${new Date(k.expiresAt).toLocaleDateString('en-IN')}` : 'No expiry'}</p>
                  </div>
                  {!k.revokedAt && (
                    <button
                      onClick={() => confirm(`Revoke “${k.name}”? Anything using it stops working at once.`) && revoke.mutate(k.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs text-red-400 hover:bg-red-500/10"
                    >
                      <Ban className="h-3.5 w-3.5" /> Revoke
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-border bg-card p-5">
        <h2 className="text-sm font-semibold">Connect WHMCS</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
          <li>
            Download the module and put it on the WHMCS server at <code className="text-foreground">modules/servers/ironwatch/ironwatch.php</code>.{' '}
            <a href="/downloads/whmcs/ironwatch.php" download className="inline-flex items-center gap-1 text-primary hover:underline">
              <Download className="h-3.5 w-3.5" /> ironwatch.php
            </a>
          </li>
          <li>Make an API key here with all five permissions, limited to your WHMCS server&apos;s public IP.</li>
          <li>
            In WHMCS: System Settings → Servers → Add New Server, module <span className="text-foreground">IronWatch</span>, hostname{' '}
            <code className="break-all text-foreground">{apiBase.replace(/^https?:\/\//, '')}</code>, tick “Secure”, and paste the key as the password. Press “Test Connection”.
          </li>
          <li>On the dedicated-server product, choose module IronWatch. On each order, put the IronWatch server ID in the service&apos;s “IronWatch Server ID” field (shown on the asset page), then press Create.</li>
          <li>Unpaid invoice → WHMCS suspends: the client can still see the server but cannot power it or open the console. Paid → unsuspended. Cancelled → the server is taken back.</li>
        </ol>
      </section>

      <NewKey open={creating} onOpenChange={setCreating} customers={customers ?? []} />
    </div>
  );
}

function NewKey({ open, onOpenChange, customers }: { open: boolean; onOpenChange: (o: boolean) => void; customers: Array<{ id: string; name: string }> }) {
  const qc = useQueryClient();
  const blank = { name: 'WHMCS', scopes: WHMCS_SCOPES, customerId: '', ips: '', days: '', password: '', code: '' };
  const [f, setF] = useState(blank);
  const [made, setMade] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const tied = !!f.customerId;
  const scopes = tied ? f.scopes.filter((s) => s !== 'provision' && s !== 'sso') : f.scopes;
  const create = useMutation({
    mutationFn: () =>
      apiPost<{ key: string }>('/api-keys', {
        name: f.name.trim(),
        scopes,
        customerId: f.customerId || undefined,
        allowedIps: f.ips.split(/[\s,]+/).filter(Boolean),
        expiresInDays: f.days ? Number(f.days) : undefined,
        password: f.password,
        code: f.code || undefined,
      }),
    onSuccess: (r) => {
      setMade(r.key);
      qc.invalidateQueries({ queryKey: ['api-keys'] });
    },
    onError: (e) => toast.error(errText(e)),
  });
  const close = (o: boolean) => {
    if (!o) {
      setF(blank);
      setMade(null);
      setCopied(false);
    }
    onOpenChange(o);
  };

  return (
    <Dialog.Root open={open} onOpenChange={close}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-background/70 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[88vh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-border bg-popover p-6 shadow-2xl">
          <div className="mb-4 flex items-center justify-between">
            <Dialog.Title className="text-lg font-semibold">{made ? 'Copy your key now' : 'New API key'}</Dialog.Title>
            <Dialog.Close className="rounded-md p-1 text-muted-foreground hover:bg-accent" aria-label="Close">
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>
          {made ? (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">This is the only time the key is shown. IronWatch keeps just a fingerprint of it, so it cannot show it again.</p>
              <div className="flex items-center gap-2 rounded-lg border border-border bg-background p-3">
                <code className="min-w-0 flex-1 break-all text-xs">{made}</code>
                <button
                  onClick={async () => {
                    await navigator.clipboard.writeText(made);
                    setCopied(true);
                  }}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <button onClick={() => close(false)} className="w-full rounded-lg border border-border px-4 py-2 text-sm">
                Done
              </button>
            </div>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                create.mutate();
              }}
            >
              <label htmlFor="key-name" className="block space-y-1 text-sm">
                <span className="text-muted-foreground">Name</span>
                <input id="key-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={inputCls} maxLength={80} />
              </label>
              <fieldset className="space-y-2">
                <legend className="mb-1 text-sm text-muted-foreground">What the key may do</legend>
                {SCOPES.map((s) => {
                  const blocked = tied && (s.key === 'provision' || s.key === 'sso');
                  return (
                    <label key={s.key} htmlFor={`scope-${s.key}`} className={cn('flex items-start gap-2.5 text-sm', blocked && 'opacity-40')}>
                      <input
                        id={`scope-${s.key}`}
                        type="checkbox"
                        disabled={blocked}
                        checked={scopes.includes(s.key)}
                        onChange={(e) => setF({ ...f, scopes: e.target.checked ? [...f.scopes, s.key] : f.scopes.filter((x) => x !== s.key) })}
                        className="mt-0.5 accent-[hsl(var(--primary))]"
                      />
                      <span>
                        <span className="font-medium">{s.label}</span>
                        <span className="block text-xs text-muted-foreground">{s.hint}</span>
                      </span>
                    </label>
                  );
                })}
              </fieldset>
              <label htmlFor="key-customer" className="block space-y-1 text-sm">
                <span className="text-muted-foreground">Servers</span>
                <select id="key-customer" value={f.customerId} onChange={(e) => setF({ ...f, customerId: e.target.value })} className={inputCls}>
                  <option value="">All servers (needed for WHMCS)</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      Only {c.name}&apos;s servers
                    </option>
                  ))}
                </select>
              </label>
              <label htmlFor="key-ips" className="block space-y-1 text-sm">
                <span className="text-muted-foreground">Only from these IPs (recommended)</span>
                <input id="key-ips" value={f.ips} onChange={(e) => setF({ ...f, ips: e.target.value })} className={inputCls} placeholder="203.0.113.10, 198.51.100.0/24" />
                <span className="block text-xs text-muted-foreground">Your WHMCS server&apos;s public IP. Empty = from anywhere.</span>
              </label>
              <label htmlFor="key-days" className="block space-y-1 text-sm">
                <span className="text-muted-foreground">Expires after (days, optional)</span>
                <input id="key-days" type="number" min={1} max={3650} value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} className={inputCls} />
              </label>
              <div className="space-y-3 rounded-lg border border-border bg-background/50 p-3">
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <ShieldCheck className="h-3.5 w-3.5 text-primary" /> A key acts without a person, so confirm it is you.
                </p>
                <label htmlFor="key-password" className="block space-y-1 text-sm">
                  <span className="text-muted-foreground">Your IronWatch password</span>
                  <input id="key-password" type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} className={inputCls} />
                </label>
                <label htmlFor="key-code" className="block space-y-1 text-sm">
                  <span className="text-muted-foreground">2-step code (if you use 2-step sign-in)</span>
                  <input id="key-code" inputMode="numeric" autoComplete="one-time-code" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} className={inputCls} maxLength={8} />
                </label>
              </div>
              <button
                type="submit"
                disabled={!f.name.trim() || !scopes.length || !f.password || create.isPending}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
              >
                {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Create key
              </button>
            </form>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
