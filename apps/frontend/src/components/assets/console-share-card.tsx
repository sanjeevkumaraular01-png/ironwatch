'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { Check, Copy, Link2, Loader2, XCircle } from 'lucide-react';
import { api, apiGet, apiPost } from '@/lib/api';
import { ShareButtons } from './share-buttons';

interface Share {
  id: string;
  status: 'PENDING' | 'ACTIVE' | 'ENDED';
  minutes: number;
  openBy: string;
  firstOpenedAt: string | null;
  endsAt: string | null;
  endedReason: string | null;
  openCount: number;
  lastClientIp: string | null;
  createdAt: string;
}

const errorText = (err: unknown) => {
  const msg = err instanceof AxiosError ? (err.response?.data as { message?: string | string[] } | undefined)?.message ?? err.message : String(err);
  return Array.isArray(msg) ? msg.join(', ') : msg;
};

const mmss = (until: string, now: number) => {
  const s = Math.max(0, Math.round((new Date(until).getTime() - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * Recommended way to give a customer the console: a link that opens only this server's screen in their
 * browser for 5 minutes. No BMC user, no password for the customer; IronWatch closes it when time is up.
 */
export function ConsoleShareCard({ assetId, hasVncPassword, onAddVnc }: { assetId: string; hasVncPassword: boolean; onAddVnc?: () => void }) {
  // Same check as the KVM tab: does this BMC speak standard VNC at all?
  const { data: vncCheck } = useQuery({ queryKey: ['kvm-vnc', assetId], queryFn: () => apiGet<{ vnc: boolean; web: boolean; checked: boolean }>(`/kvm/assets/${assetId}/vnc`), staleTime: 5 * 60_000, retry: false });
  const noVnc = !!vncCheck?.checked && !vncCheck.vnc && vncCheck.web;
  const qc = useQueryClient();
  const [link, setLink] = useState<{ id: string; url: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const list = useQuery({
    queryKey: ['console-shares', assetId],
    queryFn: () => apiGet<Share[]>(`/assets/${assetId}/console-shares`),
    retry: false,
    refetchInterval: (q) => (q.state.data?.some((s) => s.status !== 'ENDED') ? 5000 : false),
  });
  const rows = list.data ?? [];
  const live = rows.find((s) => s.status !== 'ENDED');

  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);

  const create = useMutation({
    mutationFn: () => apiPost<{ id: string; url: string }>(`/assets/${assetId}/console-shares`),
    onSuccess: (s) => {
      setLink(s);
      setCopied(false);
      qc.invalidateQueries({ queryKey: ['console-shares', assetId] });
    },
    onError: (err) => toast.error(errorText(err)),
  });

  const end = useMutation({
    mutationFn: (id: string) => api.delete(`/assets/${assetId}/console-shares/${id}`),
    onSuccess: () => {
      setLink(null);
      qc.invalidateQueries({ queryKey: ['console-shares', assetId] });
      toast.success('Console link ended');
    },
    onError: (err) => toast.error(errorText(err)),
  });

  if (list.error instanceof AxiosError && list.error.response?.status === 403) return null;

  const shown = link && live?.id === link.id ? link : null;
  const copy = async () => {
    if (!shown) return;
    try {
      await navigator.clipboard.writeText(`Server console link (5 minutes from when you press Start):\n${shown.url}`);
      setCopied(true);
    } catch {
      toast.error('Copy failed; select the link and copy it by hand');
    }
  };

  return (
    <div className="rounded-xl border border-primary/30 bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Link2 className="h-4 w-4 text-primary" /> Console link for a customer
            <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium uppercase text-primary">recommended</span>
          </h3>
          <p className="mt-0.5 max-w-xl text-xs text-muted-foreground">
            The customer opens the link in any browser and sees only this server&apos;s screen, keyboard and mouse. No BMC user, no password, no
            power or BMC settings. Their 5 minutes start when they press Start; the link must be opened within 30 minutes. IronWatch closes the
            screen when the time is up.
          </p>
        </div>
        {live ? (
          <button
            onClick={() => end.mutate(live.id)}
            disabled={end.isPending}
            className="inline-flex items-center gap-2 rounded-lg border border-red-500/40 px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-500/10 disabled:opacity-60 dark:text-red-400"
          >
            {end.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <XCircle className="h-4 w-4" />}
            End now
          </button>
        ) : (
          <button
            onClick={() => (hasVncPassword ? create.mutate() : onAddVnc?.())}
            disabled={create.isPending}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
          >
            {create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
            Create console link
          </button>
        )}
      </div>

      {!hasVncPassword && noVnc && (
        <p className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
          This BMC has no standard VNC (Supermicro, HPE, Lenovo, Gigabyte / AMI keep the console in their own web page), so a customer console link is not
          possible for it yet. Staff open it with the <span className="font-medium">Open console</span> button above.
        </p>
      )}
      {!hasVncPassword && !noVnc && (
        <p className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
          First save the BMC&apos;s VNC password: <span className="font-medium">Credentials tab → type VNC</span> (Dell iDRAC: port 5901). IronWatch enters it for the
          customer, who never sees it.
        </p>
      )}

      {live && (
        <div className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-4 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="font-medium text-foreground">
              {live.status === 'PENDING' ? 'Link sent, not opened yet' : `Customer connected${live.lastClientIp ? ` from ${live.lastClientIp}` : ''}`}
            </p>
            <p className="tabular-nums text-foreground">
              {live.status === 'PENDING' ? (
                <>Must be opened within <span className="font-semibold">{mmss(live.openBy, now)}</span></>
              ) : (
                live.endsAt && <>Ends in <span className="font-semibold">{mmss(live.endsAt, now)}</span></>
              )}
            </p>
          </div>
          {shown ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded-md bg-muted px-2 py-1.5 text-xs text-foreground">{shown.url}</code>
              <button onClick={copy} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-accent">
                {copied ? <Check className="h-4 w-4 text-emerald-500" /> : <Copy className="h-4 w-4" />}
                {copied ? 'Copied' : 'Copy link'}
              </button>
              <div className="w-full">
                <ShareButtons
                  subject="Server console access"
                  text={`Here is your server console link. Open it and press Start; you then have 5 minutes of screen, keyboard and mouse access. The link works once and must be opened within 30 minutes.

${shown.url}`}
                />
              </div>
            </div>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">The link was shown when it was created and is not kept. End it and create a new one if you need to send it again.</p>
          )}
        </div>
      )}

      {rows.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1.5 font-medium">Created</th>
                <th className="py-1.5 font-medium">Opened</th>
                <th className="py-1.5 font-medium">From</th>
                <th className="py-1.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((s) => (
                <tr key={s.id}>
                  <td className="py-1.5 text-muted-foreground">{format(new Date(s.createdAt), 'dd MMM, HH:mm')}</td>
                  <td className="py-1.5 text-muted-foreground">{s.firstOpenedAt ? `${format(new Date(s.firstOpenedAt), 'HH:mm:ss')} (${s.openCount}×)` : '—'}</td>
                  <td className="py-1.5 font-mono text-xs text-muted-foreground">{s.lastClientIp ?? '—'}</td>
                  <td className="py-1.5">
                    {s.status === 'ENDED' ? <span className="text-muted-foreground">{s.endedReason ?? 'Ended'}</span> : <span className="text-emerald-600 dark:text-emerald-400">{s.status === 'ACTIVE' ? 'In use' : 'Waiting to be opened'}</span>}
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
