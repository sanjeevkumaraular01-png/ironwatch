'use client';

import { useState } from 'react';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { Loader2, ShieldCheck, Trash2 } from 'lucide-react';
import { AxiosError } from 'axios';
import { useMyIp, useTrustedIps, useTrustIp, useUntrustIp } from '@/hooks/use-security';

const errorText = (err: unknown) => {
  const msg = err instanceof AxiosError ? (err.response?.data as { message?: string | string[] } | undefined)?.message ?? err.message : String(err);
  return Array.isArray(msg) ? msg.join(', ') : msg;
};

/** Office / VPN addresses that wrong passwords or scans never get blocked. */
export function TrustedIpsSection() {
  const { data: list } = useTrustedIps();
  const { data: me } = useMyIp();
  const trust = useTrustIp();
  const untrust = useUntrustIp();
  const [cidr, setCidr] = useState('');
  const [note, setNote] = useState('');

  const add = (value: string, label?: string) =>
    trust.mutate(
      { cidr: value, note: label || undefined },
      {
        onSuccess: () => {
          toast.success(`${value} is trusted; it will not be blocked automatically`);
          setCidr('');
          setNote('');
        },
        onError: (e) => toast.error(errorText(e)),
      },
    );

  const inputCls = 'rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none';
  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <ShieldCheck className="h-4 w-4 text-emerald-500" /> Trusted IPs
          </h2>
          <p className="mt-0.5 max-w-xl text-xs text-muted-foreground">
            Your office, VPN or monitoring addresses. IronWatch never blocks these automatically (wrong passwords, scans), so a mistyped password
            cannot lock your team out. Use a single IP or an IPv4 range such as 157.20.211.0/24.
          </p>
        </div>
        {me?.ip && (
          <div className="text-right text-xs">
            <p className="text-muted-foreground">
              You are connecting from <span className="font-mono text-foreground">{me.ip}</span>
            </p>
            {me.trusted ? (
              <p className="mt-1 text-emerald-600 dark:text-emerald-400">This address is trusted</p>
            ) : (
              <button onClick={() => add(me.ip!, 'Added from the Security page')} disabled={trust.isPending} className="mt-1 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60">
                Trust my current IP
              </button>
            )}
          </div>
        )}
      </div>

      <form
        className="mt-4 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (cidr.trim()) add(cidr.trim(), note.trim());
        }}
      >
        <input id="trusted-cidr" value={cidr} onChange={(e) => setCidr(e.target.value)} placeholder="IP or range, e.g. 157.20.211.0/24" className={`${inputCls} w-64`} />
        <input id="trusted-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note, e.g. Noida office" maxLength={200} className={`${inputCls} w-56`} />
        <button type="submit" disabled={!cidr.trim() || trust.isPending} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-accent disabled:opacity-50">
          {trust.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Add
        </button>
      </form>

      {list && list.length > 0 && (
        <ul className="mt-4 divide-y divide-border">
          {list.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="font-mono text-foreground">{t.cidr}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{t.note}</span>
              <span className="text-xs text-muted-foreground">{format(new Date(t.createdAt), 'dd MMM yyyy')}</span>
              <button onClick={() => untrust.mutate(t.id)} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-red-500" aria-label={`Stop trusting ${t.cidr}`}>
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
