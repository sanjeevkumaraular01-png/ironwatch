'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { KeyRound, Loader2 } from 'lucide-react';
import { apiGet, apiPut } from '@/lib/api';
import { errText } from '@/components/locations/locations-shared';
import { cn } from '@/lib/utils';

/** Owner switch: owners and admins must use 2-step sign-in. */
export function AdminMfaPolicy() {
  const qc = useQueryClient();
  const { data, isError } = useQuery({ queryKey: ['security-policy'], queryFn: () => apiGet<{ requireAdminMfa: boolean }>('/system/security-policy'), retry: false });
  const save = useMutation({
    mutationFn: (on: boolean) => apiPut<{ requireAdminMfa: boolean }>('/system/security-policy', { requireAdminMfa: on }),
    onSuccess: (r) => {
      toast.success(r.requireAdminMfa ? 'Owners and admins now need 2-step sign-in' : '2-step sign-in is optional again');
      qc.invalidateQueries({ queryKey: ['security-policy'] });
      qc.invalidateQueries({ queryKey: ['security-checklist'] });
    },
    onError: (e) => toast.error(errText(e)),
  });
  if (isError || !data) return null;
  const on = data.requireAdminMfa;
  return (
    <section className="flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-card p-5">
      <KeyRound className={cn('h-5 w-5', on ? 'text-emerald-400' : 'text-muted-foreground')} />
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-semibold">Require 2-step sign-in for owners and admins</h2>
        <p className="text-xs text-muted-foreground">
          {on
            ? 'On: an owner or admin without it can only set it up until it is done.'
            : 'Off. When on, owners and admins without 2-step sign-in are sent to set it up before they can do anything else. Turn it on for yourself first.'}
        </p>
      </div>
      <button
        role="switch"
        aria-checked={on}
        aria-label="Require 2-step sign-in for owners and admins"
        onClick={() => save.mutate(!on)}
        disabled={save.isPending}
        className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50', on ? 'bg-emerald-500' : 'bg-muted')}
      >
        {save.isPending ? <Loader2 className="absolute left-3.5 top-1 h-4 w-4 animate-spin text-white" /> : <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform', on ? 'translate-x-5' : 'translate-x-0.5')} />}
      </button>
    </section>
  );
}
