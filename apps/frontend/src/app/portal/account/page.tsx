'use client';

import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { toast } from 'sonner';
import { KeyRound, Loader2 } from 'lucide-react';
import { apiPost } from '@/lib/api';
import { TwoStepLogin } from '@/components/settings/two-step-login';

/** The customer's own password and 2-step login. */
export default function PortalAccountPage() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const strong = next.length >= 10 && /[A-Za-z]/.test(next) && /\d/.test(next);
  const change = useMutation({
    mutationFn: () => apiPost<{ message: string }>('/auth/password', { currentPassword: current, newPassword: next }),
    onSuccess: (r) => {
      toast.success(r.message);
      setCurrent('');
      setNext('');
      setAgain('');
    },
    onError: (e) => {
      const m = e instanceof AxiosError ? (e.response?.data as { message?: string | string[] } | undefined)?.message : String(e);
      toast.error(Array.isArray(m) ? m.join(', ') : m || 'Could not change the password');
    },
  });
  const inputCls = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none';

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">Account & security</h1>

      <section className="rounded-2xl border border-border bg-card p-6">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <KeyRound className="h-4 w-4 text-primary" /> Change password
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">At least 10 characters with letters and numbers. Your other devices are signed out afterwards.</p>
        <form
          className="mt-4 grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (strong && next === again) change.mutate();
          }}
        >
          <label htmlFor="pw-current" className="space-y-1 text-sm">
            <span className="text-muted-foreground">Current password</span>
            <input id="pw-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className={inputCls} />
          </label>
          <label htmlFor="pw-new" className="space-y-1 text-sm">
            <span className="text-muted-foreground">New password</span>
            <input id="pw-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className={inputCls} />
          </label>
          <label htmlFor="pw-again" className="space-y-1 text-sm">
            <span className="text-muted-foreground">New password again</span>
            <input id="pw-again" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} className={inputCls} />
          </label>
          {next && !strong && <p className="text-xs text-amber-400">Use at least 10 characters with letters and numbers.</p>}
          {again && next !== again && <p className="text-xs text-amber-400">The new passwords do not match.</p>}
          <button
            type="submit"
            disabled={!current || !strong || next !== again || change.isPending}
            className="inline-flex w-fit items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
          >
            {change.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Change password
          </button>
        </form>
      </section>

      <TwoStepLogin />
    </div>
  );
}
