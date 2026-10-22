'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, ShieldAlert } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth.store';

interface SsoResponse {
  user: Parameters<ReturnType<typeof useAuthStore.getState>['setAuth']>[0];
  tokens: { accessToken: string; refreshToken: string };
  organizations: Parameters<ReturnType<typeof useAuthStore.getState>['setAuth']>[3];
}

/**
 * Landing page of the one-time sign-in link from the billing system (WHMCS "Log in to panel"). The token is in
 * the #fragment, which the browser never sends anywhere; it is removed from the address bar before it is used.
 */
export default function SsoPage() {
  const router = useRouter();
  const setAuth = useAuthStore((s) => s.setAuth);
  const [error, setError] = useState<string | null>(null);
  const once = useRef(false);

  useEffect(() => {
    if (once.current) return;
    once.current = true;
    const token = window.location.hash.slice(1);
    window.history.replaceState(null, '', '/sso');
    if (!token) {
      setError('This sign-in link is incomplete. Open the panel again from your billing account.');
      return;
    }
    api
      .post<{ data: SsoResponse }>('/auth/sso', { token })
      .then(({ data }) => {
        const r = data.data;
        setAuth(r.user, r.tokens.accessToken, r.tokens.refreshToken, r.organizations ?? []);
        router.replace('/portal');
      })
      .catch((e: { response?: { data?: { message?: string } } }) => {
        setError(e.response?.data?.message ?? 'Could not sign you in. Open the panel again from your billing account.');
      });
  }, [router, setAuth]);

  return (
    <div className="dark flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
      <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 text-center">
        {error ? (
          <>
            <ShieldAlert className="mx-auto h-8 w-8 text-amber-400" />
            <h1 className="mt-3 text-lg font-semibold">Sign-in link not accepted</h1>
            <p className="mt-2 text-sm text-muted-foreground">{error}</p>
            <a href="/login" className="mt-5 inline-block text-sm text-primary hover:underline">
              Sign in with email and password
            </a>
          </>
        ) : (
          <>
            <Loader2 className="mx-auto h-8 w-8 animate-spin text-primary" />
            <p className="mt-3 text-sm text-muted-foreground">Signing you in to your servers…</p>
          </>
        )}
      </div>
    </div>
  );
}
