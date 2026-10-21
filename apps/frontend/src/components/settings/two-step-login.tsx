'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { toast } from 'sonner';
import { Copy, KeyRound, Loader2, ShieldCheck, ShieldOff } from 'lucide-react';
import { apiGet, apiPost } from '@/lib/api';

const errorText = (err: unknown) => {
  const msg = err instanceof AxiosError ? (err.response?.data as { message?: string | string[] } | undefined)?.message ?? err.message : String(err);
  return Array.isArray(msg) ? msg.join(', ') : msg;
};

/** Turn on an authenticator-app code (Google Authenticator, Microsoft Authenticator, Authy) for this account. */
export function TwoStepLogin() {
  const qc = useQueryClient();
  const { data: me, isLoading } = useQuery({ queryKey: ['auth-me'], queryFn: () => apiGet<{ email: string; mfaEnabled: boolean }>('/auth/me') });
  const [setup, setSetup] = useState<{ secret: string; qrCodeUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);

  const start = useMutation({
    mutationFn: () => apiPost<{ secret: string; qrCodeUrl: string }>('/auth/mfa/setup'),
    onSuccess: (s) => {
      setSetup(s);
      setCode('');
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const verify = useMutation({
    mutationFn: () => apiPost<{ backupCodes: string[] }>('/auth/mfa/verify', { code: code.trim() }),
    onSuccess: (r) => {
      setBackupCodes(r.backupCodes);
      setSetup(null);
      setCode('');
      qc.invalidateQueries({ queryKey: ['auth-me'] });
      toast.success('2-step login is on');
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const disable = useMutation({
    mutationFn: () => apiPost('/auth/mfa/disable', { code: code.trim() }),
    onSuccess: () => {
      setCode('');
      qc.invalidateQueries({ queryKey: ['auth-me'] });
      toast.success('2-step login is off');
    },
    onError: (e) => toast.error(errorText(e)),
  });

  const inputCls = 'w-40 rounded-lg border border-border bg-background px-3 py-2 text-center font-mono text-lg tracking-widest focus:border-primary focus:outline-none';
  if (isLoading) return <div className="h-40 animate-pulse rounded-xl border border-border bg-card" />;

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="flex items-start gap-3">
        {me?.mfaEnabled ? <ShieldCheck className="mt-0.5 h-5 w-5 text-emerald-500" /> : <KeyRound className="mt-0.5 h-5 w-5 text-muted-foreground" />}
        <div>
          <h3 className="text-sm font-semibold text-foreground">
            2-step login{' '}
            {me?.mfaEnabled ? <span className="text-emerald-600 dark:text-emerald-400">· on</span> : <span className="text-muted-foreground">· off</span>}
          </h3>
          <p className="mt-0.5 max-w-xl text-xs text-muted-foreground">
            After your password, IronWatch asks for the 6-digit code from an authenticator app on your phone (Google Authenticator, Microsoft
            Authenticator, Authy). A stolen password alone is then not enough to log in to {me?.email}.
          </p>
        </div>
      </div>

      {backupCodes && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4">
          <p className="text-sm font-medium text-foreground">Backup codes: save them now</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Each works once, in place of the app code, if you lose your phone. They are not shown again.</p>
          <div className="mt-3 grid grid-cols-2 gap-1.5 font-mono text-sm sm:grid-cols-5">
            {backupCodes.map((c) => (
              <span key={c} className="rounded bg-background px-2 py-1 text-center text-foreground">
                {c}
              </span>
            ))}
          </div>
          <button
            onClick={() => void navigator.clipboard.writeText(backupCodes.join('\n')).then(() => toast.success('Backup codes copied'))}
            className="mt-3 inline-flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-accent"
          >
            <Copy className="h-4 w-4" /> Copy codes
          </button>
        </div>
      )}

      {!me?.mfaEnabled && !setup && (
        <button
          onClick={() => start.mutate()}
          disabled={start.isPending}
          className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
        >
          {start.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Turn on 2-step login
        </button>
      )}

      {setup && (
        <div className="flex flex-wrap items-start gap-6">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={setup.qrCodeUrl} alt="QR code for the authenticator app" className="h-44 w-44 rounded-lg bg-white p-2" />
          <div className="space-y-3 text-sm">
            <ol className="list-decimal space-y-1 pl-4 text-muted-foreground">
              <li>Open the authenticator app and add an account by scanning this QR code.</li>
              <li>
                No camera? Enter this key by hand: <span className="break-all font-mono text-foreground">{setup.secret}</span>
              </li>
              <li>Type the 6-digit code the app shows.</li>
            </ol>
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                verify.mutate();
              }}
            >
              <input
                id="mfa-code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                className={inputCls}
              />
              <button
                type="submit"
                disabled={code.length !== 6 || verify.isPending}
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                {verify.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Turn on
              </button>
              <button type="button" onClick={() => setSetup(null)} className="rounded-lg px-3 py-2 text-sm text-muted-foreground hover:text-foreground">
                Cancel
              </button>
            </form>
          </div>
        </div>
      )}

      {me?.mfaEnabled && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            disable.mutate();
          }}
        >
          <span className="text-sm text-muted-foreground">To turn it off, enter a current code:</span>
          <input
            id="mfa-disable-code"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            inputMode="numeric"
            placeholder="123456"
            className={inputCls}
          />
          <button
            type="submit"
            disabled={code.length !== 6 || disable.isPending}
            className="inline-flex items-center gap-2 rounded-lg border border-red-500/40 px-3 py-2 text-sm text-red-600 hover:bg-red-500/10 disabled:opacity-50 dark:text-red-400"
          >
            {disable.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldOff className="h-4 w-4" />} Turn off
          </button>
        </form>
      )}
    </div>
  );
}
