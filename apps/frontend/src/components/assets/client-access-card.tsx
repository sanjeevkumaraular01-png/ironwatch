'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { Check, Copy, Loader2, UserPlus, UserX } from 'lucide-react';
import { api, apiGet, apiPost } from '@/lib/api';
import { ShareButtons } from './share-buttons';

interface AccessRow {
  id: string;
  username: string;
  role: string;
  expiresAt: string;
  status: 'ACTIVE' | 'REMOVED' | 'REMOVE_FAILED';
  removedAt: string | null;
  lastError: string | null;
  createdAt: string;
}

interface Created {
  id: string;
  username: string;
  password: string;
  role: string;
  loginUrl: string;
  expiresAt: string;
  minutes: number;
  viaAgent: boolean;
}

const errorText = (err: unknown) => {
  const msg = err instanceof AxiosError ? (err.response?.data as { message?: string | string[] } | undefined)?.message ?? err.message : String(err);
  return Array.isArray(msg) ? msg.join(', ') : msg;
};

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

const left = (until: string, now: number) => {
  const s = Math.max(0, Math.round((new Date(until).getTime() - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * Gives a customer a 5-minute login to this server's BMC (iDRAC / iLO): IronWatch creates the user in
 * the BMC, shows the password once, and removes the user again when the time is up.
 */
export function ClientAccessCard({ assetId, bmcAddress }: { assetId: string; bmcAddress?: string }) {
  const qc = useQueryClient();
  const [created, setCreated] = useState<Created | null>(null);
  const [copied, setCopied] = useState(false);

  const list = useQuery({
    queryKey: ['client-access', assetId],
    queryFn: () => apiGet<AccessRow[]>(`/assets/${assetId}/client-access`),
    retry: false,
    refetchInterval: (q) => (q.state.data?.some((r) => r.status !== 'REMOVED') ? 5000 : false),
  });
  const rows = list.data ?? [];
  const active = rows.find((r) => r.status === 'ACTIVE');
  const now = useNow(!!active || !!created);

  const create = useMutation({
    mutationFn: () => apiPost<Created>(`/assets/${assetId}/client-access`, undefined, { timeout: 180_000 }),
    onSuccess: (c) => {
      setCreated(c);
      setCopied(false);
      qc.invalidateQueries({ queryKey: ['client-access', assetId] });
      toast.success(`Client login ${c.username} created for ${c.minutes} minutes`);
    },
    onError: (err) => toast.error(errorText(err)),
  });

  const revoke = useMutation({
    mutationFn: (id: string) => api.delete(`/assets/${assetId}/client-access/${id}`, { timeout: 120_000 }),
    onSuccess: () => {
      setCreated(null);
      qc.invalidateQueries({ queryKey: ['client-access', assetId] });
      toast.success('Client login removed from the BMC');
    },
    onError: (err) => toast.error(errorText(err)),
  });

  // Only organization admins may hand out BMC logins
  if (list.error instanceof AxiosError && list.error.response?.status === 403) return null;

  const shown = created && active?.id === created.id ? created : null;
  const copyAll = async () => {
    if (!shown) return;
    const text = `BMC login (valid ${shown.minutes} minutes)\nURL: ${shown.loginUrl}\nUsername: ${shown.username}\nPassword: ${shown.password}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      toast.error('Copy failed; select the text and copy it by hand');
    }
  };

  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Client login (5 minutes)</h3>
          <p className="mt-0.5 max-w-xl text-xs text-muted-foreground">
            Creates a temporary user inside this server&apos;s BMC for a customer. They log in to the BMC and open its Virtual Console. After 5
            minutes IronWatch removes the user; to give access again, create a new login.
          </p>
        </div>
        {active ? (
          <button
            onClick={() => revoke.mutate(active.id)}
            disabled={revoke.isPending}
            className="inline-flex items-center gap-2 rounded-lg border border-red-500/40 px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-500/10 disabled:opacity-60 dark:text-red-400"
          >
            {revoke.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserX className="h-4 w-4" />}
            End now
          </button>
        ) : (
          <button
            onClick={() => create.mutate()}
            disabled={create.isPending}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
          >
            {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
            {create.isPending ? 'Creating user in the BMC…' : 'Create client login'}
          </button>
        )}
      </div>

      {active && (
        <div className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm font-medium text-foreground">
              Active login <span className="font-mono">{active.username}</span>
            </p>
            <p className="text-sm tabular-nums text-foreground">
              Ends in <span className="font-semibold">{left(active.expiresAt, now)}</span>
            </p>
          </div>
          {shown ? (
            <>
              <dl className="mt-3 grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[8rem_1fr]">
                <dt className="text-muted-foreground">Login URL</dt>
                <dd className="font-mono text-foreground">{shown.loginUrl}</dd>
                <dt className="text-muted-foreground">Username</dt>
                <dd className="font-mono text-foreground">{shown.username}</dd>
                <dt className="text-muted-foreground">Password</dt>
                <dd className="font-mono text-foreground">{shown.password}</dd>
                <dt className="text-muted-foreground">BMC role</dt>
                <dd className="text-foreground">{shown.role} (virtual console and power control)</dd>
              </dl>
              <button onClick={copyAll} className="mt-3 inline-flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-accent">
                {copied ? <Check className="h-4 w-4 text-emerald-500" /> : <Copy className="h-4 w-4" />}
                {copied ? 'Copied' : 'Copy for the customer'}
              </button>
              <div className="mt-3">
                <ShareButtons
                  subject="Server BMC login"
                  text={`BMC login (valid ${shown.minutes} minutes)
URL: ${shown.loginUrl}
Username: ${shown.username}
Password: ${shown.password}

Open the URL, accept the certificate warning, log in, then open Virtual Console.`}
                />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">The password is shown only now; IronWatch does not keep it.</p>
              {shown.viaAgent && (
                <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
                  This BMC is on a private data-center network: the customer can open the login URL only from inside that network (or over a VPN).
                </p>
              )}
            </>
          ) : (
            <>
              {bmcAddress && (
                <dl className="mt-3 grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[8rem_1fr]">
                  <dt className="text-muted-foreground">Login URL</dt>
                  <dd className="font-mono text-foreground">https://{bmcAddress}</dd>
                  <dt className="text-muted-foreground">Username</dt>
                  <dd className="font-mono text-foreground">{active.username}</dd>
                </dl>
              )}
              <p className="mt-2 text-xs text-muted-foreground">
                The password was shown only when this login was created and is not kept. If you did not copy it, press End now and create a new login.
              </p>
            </>
          )}
        </div>
      )}

      {rows.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1.5 font-medium">User</th>
                <th className="py-1.5 font-medium">Created</th>
                <th className="py-1.5 font-medium">Ended</th>
                <th className="py-1.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="py-1.5 font-mono text-foreground">{r.username}</td>
                  <td className="py-1.5 text-muted-foreground">{format(new Date(r.createdAt), 'dd MMM, HH:mm:ss')}</td>
                  <td className="py-1.5 text-muted-foreground">{r.removedAt ? format(new Date(r.removedAt), 'dd MMM, HH:mm:ss') : '—'}</td>
                  <td className="py-1.5">
                    {r.status === 'ACTIVE' && <span className="text-emerald-600 dark:text-emerald-400">Active · {left(r.expiresAt, now)} left</span>}
                    {r.status === 'REMOVED' && <span className="text-muted-foreground">Removed from BMC</span>}
                    {r.status === 'REMOVE_FAILED' && (
                      <span className="text-red-600 dark:text-red-400" title={r.lastError ?? undefined}>
                        Not removed yet, retrying every minute{r.lastError ? `: ${r.lastError}` : ''}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
