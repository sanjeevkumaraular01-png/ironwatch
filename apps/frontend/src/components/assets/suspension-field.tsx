'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, Copy, Loader2 } from 'lucide-react';
import { apiPost } from '@/lib/api';

/** The asset id WHMCS needs in the "IronWatch Server ID" field, with a copy button. */
export function ServerIdField({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="inline-flex items-center gap-2">
      <code className="font-mono text-xs">{id}</code>
      <button
        type="button"
        aria-label="Copy server ID"
        onClick={async () => {
          await navigator.clipboard.writeText(id);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
      </button>
    </span>
  );
}

/** Billing suspension: the customer may look at the server but not power it or open the console. */
export function SuspensionField({ assetId, suspendedAt, reason, hasCustomer }: { assetId: string; suspendedAt?: string | null; reason?: string | null; hasCustomer: boolean }) {
  const qc = useQueryClient();
  const toggle = useMutation({
    mutationFn: (suspended: boolean) => apiPost(`/customers/servers/${assetId}/suspension`, { suspended }),
    onSuccess: (_r, suspended) => {
      toast.success(suspended ? 'Suspended: the customer can look but not power or open the console' : 'Suspension lifted');
      qc.invalidateQueries({ queryKey: ['asset', assetId] });
      qc.invalidateQueries({ queryKey: ['assets'] });
    },
    onError: () => toast.error('Could not change the suspension'),
  });
  if (!hasCustomer && !suspendedAt) return <span className="text-muted-foreground">Not rented out</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {suspendedAt ? (
        <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-300" title={reason ?? undefined}>
          Suspended{reason ? ` · ${reason}` : ''}
        </span>
      ) : (
        <span className="text-emerald-400">Active</span>
      )}
      <button
        type="button"
        disabled={toggle.isPending}
        onClick={() => (suspendedAt || confirm('Suspend this server for its customer? They keep seeing it but cannot power it or open the console.')) && toggle.mutate(!suspendedAt)}
        className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
      >
        {toggle.isPending && <Loader2 className="h-3 w-3 animate-spin" />} {suspendedAt ? 'Lift suspension' : 'Suspend'}
      </button>
    </span>
  );
}
