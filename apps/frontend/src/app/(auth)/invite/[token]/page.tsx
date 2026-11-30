'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { CheckCircle2, Eye, EyeOff, Loader2, XCircle } from 'lucide-react';
import { apiGet, apiPost } from '@/lib/api';

interface Invite {
  email: string;
  firstName: string | null;
  lastName: string | null;
  organization: string | null;
  /** The account already has a password: this link replaces it */
  reset?: boolean;
}

const inputCls =
  'w-full rounded-lg border border-input bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';
const reason = (e: unknown) => {
  const m = e instanceof AxiosError ? ((e.response?.data as { errors?: string[] } | undefined)?.errors?.[0] ?? (e.response?.data as { message?: string | string[] } | undefined)?.message) : undefined;
  return (Array.isArray(m) ? m[0] : m) ?? 'Something went wrong. Try again.';
};

/** The invitation link: the invited person chooses their name and password, then signs in. A reset link: just the new password. */
export default function AcceptInvitePage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [show, setShow] = useState(false);

  const { data: invite, error, isLoading } = useQuery({
    queryKey: ['invite', token],
    queryFn: async () => {
      const d = await apiGet<Invite>(`/invites/${token}`);
      setFirst(d.firstName ?? '');
      setLast(d.lastName ?? '');
      return d;
    },
    retry: false,
  });
  const accept = useMutation({
    mutationFn: () => apiPost<{ email: string }>(`/invites/${token}/accept`, { password, firstName: first || undefined, lastName: last || undefined }),
  });

  const strongEnough = password.length >= 10 && /[A-Za-z]/.test(password) && /\d/.test(password);
  const card = 'rounded-2xl border border-white/10 bg-slate-900/70 p-6 shadow-2xl shadow-black/50 backdrop-blur-md';

  if (isLoading) return <div className={`${card} flex justify-center`}><Loader2 className="h-5 w-5 animate-spin text-primary" /></div>;

  if (error || !invite)
    return (
      <div className={`${card} text-center`}>
        <XCircle className="mx-auto h-8 w-8 text-red-400" />
        <h2 className="mt-3 font-semibold text-white">Invitation link not valid</h2>
        <p className="mt-1 text-sm text-slate-400">{reason(error)}</p>
        <Link href="/login" className="mt-4 inline-block text-sm text-primary hover:underline">Go to sign in</Link>
      </div>
    );

  const reset = !!invite.reset;

  if (accept.isSuccess)
    return (
      <div className={`${card} text-center`}>
        <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-400" />
        <h2 className="mt-3 font-semibold text-white">{reset ? 'Your password is changed' : 'Your account is ready'}</h2>
        <p className="mt-1 text-sm text-slate-400">Sign in with {invite.email} and the password you just chose.{reset && ' Any other signed-in session has been ended.'}</p>
        <button onClick={() => router.push('/login')} className="mt-4 w-full rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground">
          Sign in
        </button>
      </div>
    );

  return (
    <div className={card}>
      <h2 className="font-semibold text-white">{reset ? 'Choose a new password' : 'Welcome to IronWatch'}</h2>
      <p className="mt-1 text-sm text-slate-400">
        {reset ? (
          <>This link resets the password of <span className="text-slate-200">{invite.email}</span>{invite.organization ? ` (${invite.organization})` : ''}. Choose a new one below.</>
        ) : (
          <>You are invited{invite.organization ? ` to ${invite.organization}` : ''} as <span className="text-slate-200">{invite.email}</span>. Choose your password to finish.</>
        )}
      </p>
      <form
        className="mt-5 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (strongEnough && password === again) accept.mutate();
        }}
      >
        {!reset && <div className="grid grid-cols-2 gap-3">
          <label htmlFor="inv-first" className="space-y-1.5 text-sm">
            <span className="font-medium text-foreground">First name</span>
            <input id="inv-first" value={first} onChange={(e) => setFirst(e.target.value)} maxLength={60} autoComplete="given-name" className={inputCls} />
          </label>
          <label htmlFor="inv-last" className="space-y-1.5 text-sm">
            <span className="font-medium text-foreground">Last name</span>
            <input id="inv-last" value={last} onChange={(e) => setLast(e.target.value)} maxLength={60} autoComplete="family-name" className={inputCls} />
          </label>
        </div>}
        <label htmlFor="inv-pass" className="block space-y-1.5 text-sm">
          <span className="font-medium text-foreground">Password</span>
          <span className="relative block">
            <input id="inv-pass" type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" className={`${inputCls} pr-10`} />
            <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
              {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </span>
          <span className={`block text-xs ${password && !strongEnough ? 'text-amber-400' : 'text-slate-500'}`}>At least 10 characters, with letters and numbers.</span>
        </label>
        <label htmlFor="inv-again" className="block space-y-1.5 text-sm">
          <span className="font-medium text-foreground">Password again</span>
          <input id="inv-again" type={show ? 'text' : 'password'} value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" className={inputCls} />
          {again && again !== password && <span className="block text-xs text-amber-400">The two passwords are different.</span>}
        </label>
        {accept.isError && <p className="text-sm text-red-400">{reason(accept.error)}</p>}
        <button
          type="submit"
          disabled={!strongEnough || password !== again || accept.isPending}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground disabled:opacity-60"
        >
          {accept.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
          {reset ? 'Set new password' : 'Create my account'}
        </button>
      </form>
    </div>
  );
}
