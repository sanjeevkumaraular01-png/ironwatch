'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Dialog from '@radix-ui/react-dialog';
import { AxiosError } from 'axios';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import { Copy, Eye, KeyRound, Loader2, RefreshCw, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { api, apiGet, apiPost } from '@/lib/api';
import { cn } from '@/lib/utils';

interface VaultItem {
  id: string;
  type: 'REDFISH' | 'IPMI' | 'VNC';
  username: string | null;
  asset: { id: string; hostname: string | null; ipmiAddress: string | null };
  weaknesses: string[];
  rotatable: boolean;
  lastRotatedAt: string | null;
  rotationStatus: 'ok' | 'failed' | 'unverified' | null;
  rotationError: string | null;
  createdAt: string;
}

const errText = (e: unknown) => {
  const m = e instanceof AxiosError ? (e.response?.data as { message?: string | string[] } | undefined)?.message ?? e.message : String(e);
  return Array.isArray(m) ? m.join(', ') : m;
};

/** Every stored BMC login: weak or factory passwords, automatic rotation, owner-only reveal. */
export function PasswordVault() {
  const qc = useQueryClient();
  const { data, error } = useQuery({ queryKey: ['vault'], queryFn: () => apiGet<{ rotationDays: number; items: VaultItem[] }>('/vault/credentials'), retry: false });
  const [rotateItem, setRotateItem] = useState<VaultItem | null>(null);
  const [revealItem, setRevealItem] = useState<VaultItem | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['vault'] });

  const policy = useMutation({
    mutationFn: (days: number) => api.put('/vault/policy', { days }),
    onSuccess: () => {
      refresh();
      toast.success('Rotation schedule saved');
    },
    onError: (e) => toast.error(errText(e)),
  });

  if (error instanceof AxiosError && error.response?.status === 403) return null;
  const items = data?.items ?? [];
  const weak = items.filter((i) => i.weaknesses.length);

  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <KeyRound className="h-4 w-4 text-primary" /> BMC password vault
          </h2>
          <p className="mt-0.5 max-w-2xl text-xs text-muted-foreground">
            The iDRAC / iLO / BMC logins IronWatch keeps (encrypted). Weak and factory passwords are flagged. Rotation sets a new 16-character
            password on the BMC, confirms a login with it, and keeps the old one encrypted for 30 days.
          </p>
        </div>
        <label htmlFor="vault-days" className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">Rotate automatically</span>
          <select id="vault-days" value={data?.rotationDays ?? 0} onChange={(e) => policy.mutate(Number(e.target.value))} className="rounded-lg border border-border bg-background px-2 py-1.5 text-sm">
            <option value={0}>Off</option>
            <option value={30}>Every 30 days</option>
            <option value={60}>Every 60 days</option>
            <option value={90}>Every 90 days</option>
          </select>
        </label>
      </div>

      <div className="mt-4 flex flex-wrap gap-2 text-xs">
        <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-medium', weak.length ? 'bg-red-500/10 text-red-500' : 'bg-emerald-500/10 text-emerald-500')}>
          {weak.length ? <ShieldAlert className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
          {weak.length ? `${weak.length} weak or default password${weak.length === 1 ? '' : 's'}` : 'No weak passwords'}
        </span>
        <span className="rounded-full bg-muted px-2.5 py-1 text-muted-foreground">{items.length} stored logins</span>
      </div>

      {items.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2 font-medium">Server</th>
                <th className="py-2 font-medium">Login</th>
                <th className="py-2 font-medium">Password</th>
                <th className="py-2 font-medium">Last changed by IronWatch</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {items.map((c) => (
                <tr key={c.id} className="align-top">
                  <td className="py-2.5">
                    <Link href={`/assets/${c.asset.id}`} className="font-medium hover:text-primary">
                      {c.asset.hostname ?? c.asset.ipmiAddress}
                    </Link>
                    <p className="font-mono text-xs text-muted-foreground">{c.asset.ipmiAddress}</p>
                  </td>
                  <td className="py-2.5">
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase">{c.type}</span> <span className="font-mono">{c.username ?? '—'}</span>
                  </td>
                  <td className="py-2.5">
                    {c.weaknesses.length ? (
                      <span className="text-xs text-red-500">{c.weaknesses.join(', ')}</span>
                    ) : (
                      <span className="text-xs text-emerald-500">Strong</span>
                    )}
                  </td>
                  <td className="py-2.5 text-xs">
                    {c.lastRotatedAt ? formatDistanceToNow(new Date(c.lastRotatedAt), { addSuffix: true }) : <span className="text-muted-foreground">never</span>}
                    {c.rotationStatus && c.rotationStatus !== 'ok' && (
                      <p className={c.rotationStatus === 'failed' ? 'text-red-500' : 'text-amber-500'} title={c.rotationError ?? undefined}>
                        {c.rotationStatus === 'failed' ? 'Last rotation failed' : 'Not confirmed yet'}
                        {c.rotationError ? `: ${c.rotationError}` : ''}
                      </p>
                    )}
                  </td>
                  <td className="py-2.5 text-right">
                    <div className="flex justify-end gap-1.5">
                      {c.rotatable && (
                        <button onClick={() => setRotateItem(c)} className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs hover:border-primary/40">
                          <RefreshCw className="h-3 w-3" /> Rotate
                        </button>
                      )}
                      <button onClick={() => setRevealItem(c)} className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs hover:border-primary/40">
                        <Eye className="h-3 w-3" /> Show
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <RotateDialog item={rotateItem} onClose={() => setRotateItem(null)} onDone={refresh} />
      <RevealDialog item={revealItem} onClose={() => setRevealItem(null)} />
    </section>
  );
}

function Shell({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-background/70 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-popover p-6 shadow-2xl">
          <div className="mb-3 flex items-center justify-between">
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

function RotateDialog({ item, onClose, onDone }: { item: VaultItem | null; onClose: () => void; onDone: () => void }) {
  const rotate = useMutation({
    mutationFn: () => apiPost<{ status: string; error: string | null }>(`/vault/credentials/${item?.id}/rotate`, undefined, { timeout: 240_000 }),
    onSuccess: (r) => {
      onDone();
      if (r.status === 'ok') toast.success('New password set on the BMC and confirmed');
      else if (r.status === 'unverified') toast.warning(r.error ?? 'Changed, but not confirmed yet');
      else toast.error(r.error ?? 'Rotation failed; nothing was changed');
      onClose();
    },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <Shell open={!!item} onClose={onClose} title="Rotate BMC password">
      <p className="text-sm text-muted-foreground">
        IronWatch sets a new random password for <span className="font-mono text-foreground">{item?.username}</span> on{' '}
        <span className="font-medium text-foreground">{item?.asset.hostname}</span>, logs in with it to confirm, then stores it. Anyone who logs in to this
        BMC directly with the old password needs the new one from here (Show). Old iDRACs can take 1-2 minutes.
      </p>
      <div className="mt-5 flex justify-end gap-2">
        <Dialog.Close className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</Dialog.Close>
        <button onClick={() => rotate.mutate()} disabled={rotate.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">
          {rotate.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} {rotate.isPending ? 'Changing on the BMC…' : 'Rotate now'}
        </button>
      </div>
    </Shell>
  );
}

function RevealDialog({ item, onClose }: { item: VaultItem | null; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [shown, setShown] = useState<{ username: string | null; password: string } | null>(null);
  useEffect(() => {
    if (!item) {
      setPassword('');
      setCode('');
      setShown(null);
    }
  }, [item]);
  // Hide again after 30 seconds
  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setShown(null), 30_000);
    return () => clearTimeout(t);
  }, [shown]);
  const reveal = useMutation({
    mutationFn: () => apiPost<{ username: string | null; password: string }>(`/vault/credentials/${item?.id}/reveal`, { password, code: code || undefined }),
    onSuccess: (r) => {
      setShown(r);
      setPassword('');
      setCode('');
    },
    onError: (e) => toast.error(errText(e)),
  });
  const inputCls = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none';
  return (
    <Shell open={!!item} onClose={onClose} title="Show BMC password">
      {shown ? (
        <div className="space-y-3">
          <dl className="grid grid-cols-[6rem_1fr] gap-y-2 text-sm">
            <dt className="text-muted-foreground">Server</dt>
            <dd>{item?.asset.hostname}</dd>
            <dt className="text-muted-foreground">Username</dt>
            <dd className="font-mono">{shown.username}</dd>
            <dt className="text-muted-foreground">Password</dt>
            <dd className="break-all font-mono">{shown.password}</dd>
          </dl>
          <button onClick={() => void navigator.clipboard.writeText(shown.password).then(() => toast.success('Copied'))} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-sm">
            <Copy className="h-4 w-4" /> Copy password
          </button>
          <p className="text-xs text-muted-foreground">Hidden again in 30 seconds. This was written to the audit log.</p>
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (password) reveal.mutate();
          }}
        >
          <p className="text-sm text-muted-foreground">Owners only. Confirm it is you: your IronWatch password, and your 2-step code if you use 2-step login.</p>
          <input id="reveal-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Your IronWatch password" className={inputCls} />
          <input id="reveal-code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="2-step code (if on)" className={inputCls} />
          <button type="submit" disabled={!password || reveal.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
            {reveal.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Show password
          </button>
        </form>
      )}
    </Shell>
  );
}
