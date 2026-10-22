'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Dialog from '@radix-ui/react-dialog';
import { AxiosError } from 'axios';
import { format, formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import { ArrowLeft, Cpu, HardDrive, Loader2, MemoryStick, Monitor, Power, PowerOff, RotateCcw } from 'lucide-react';
import { apiGet, apiPost } from '@/lib/api';
import { cn } from '@/lib/utils';
import { STATUS, gb, usePortalMe, type PortalServer } from '@/components/portal/portal-shared';

type PowerAction = 'on' | 'off' | 'restart';
const ACTIONS: Record<PowerAction, { label: string; icon: React.ElementType; confirm: string; tone: string }> = {
  on: { label: 'Power on', icon: Power, confirm: 'Turn the server on?', tone: 'text-emerald-400' },
  off: { label: 'Power off', icon: PowerOff, confirm: 'Turn the server off? Anything running on it stops at once, like pulling the plug.', tone: 'text-red-400' },
  restart: { label: 'Restart', icon: RotateCcw, confirm: 'Restart the server? Running programs stop and the server boots again.', tone: 'text-amber-400' },
};

const err = (e: unknown) => {
  const m = e instanceof AxiosError ? (e.response?.data as { message?: string | string[] } | undefined)?.message ?? e.message : String(e);
  return Array.isArray(m) ? m.join(', ') : m;
};

export default function PortalServerPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const { data: me } = usePortalMe();
  // A suspended server (unpaid invoice) can be looked at, not powered or opened
  const can = (p: string) => (!!me?.customer?.permissions.includes(p) || me?.role !== 'CUSTOMER') && !(s?.suspendedAt && (p === 'power' || p === 'kvm'));
  const [confirm, setConfirm] = useState<PowerAction | null>(null);

  const { data: s, isLoading } = useQuery({
    queryKey: ['portal-server', id],
    queryFn: () => apiGet<PortalServer & { hardwareReadAt: string | null }>(`/portal/servers/${id}`),
  });
  const power = useQuery({
    queryKey: ['portal-power', id],
    queryFn: () => apiGet<{ powerState: string }>(`/portal/servers/${id}/power`),
    retry: false,
    refetchInterval: 60_000,
  });

  const act = useMutation({
    mutationFn: (action: PowerAction) => apiPost<{ message: string }>(`/portal/servers/${id}/power`, { action }, { timeout: 90_000 }),
    onSuccess: (r, action) => {
      toast.success(/already/i.test(r.message) ? r.message : `${ACTIONS[action].label}: command sent`);
      setConfirm(null);
      setTimeout(() => qc.invalidateQueries({ queryKey: ['portal-power', id] }), 20_000);
    },
    onError: (e) => toast.error(err(e)),
  });
  const consoleLink = useMutation({
    mutationFn: () => apiPost<{ url: string; minutes: number }>(`/portal/servers/${id}/console`),
    onSuccess: (r) => {
      window.open(r.url, '_blank', 'noopener,noreferrer');
      toast.success(`Console opened in a new tab (${r.minutes} minutes)`);
    },
    onError: (e) => toast.error(err(e)),
  });

  if (isLoading || !s) return <div className="h-64 animate-pulse rounded-2xl border border-border bg-card" />;
  const st = STATUS[s.status] ?? STATUS.UNKNOWN;
  const ps = power.data?.powerState;

  return (
    <div className="space-y-6">
      <Link href="/portal" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> My servers
      </Link>

      {s.suspendedAt && (
        <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          <span className="font-semibold">This server is suspended.</span> {s.suspendReason ?? ''} Power and console come back as soon as your provider lifts the suspension.
        </div>
      )}

      <section className="relative overflow-hidden rounded-2xl border border-border bg-card p-6">
        <span className="pointer-events-none absolute -left-16 -top-24 h-56 w-56 rounded-full bg-primary/15 blur-3xl" />
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{s.hostname}</h1>
            <p className="text-sm text-muted-foreground">{[s.vendor, s.model].filter(Boolean).join(' ') || 'Server'}</p>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              <span className={cn('inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 font-medium', st.text)}>
                <span className={cn('h-2 w-2 rounded-full', st.dot)} /> {st.label}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-muted-foreground">
                Power:{' '}
                {power.isLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <span className={ps === 'On' || ps === 'ON' ? 'text-emerald-400' : ps === 'Off' || ps === 'OFF' ? 'text-red-400' : ''}>{ps ?? 'unknown'}</span>}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {can('power') &&
              (Object.keys(ACTIONS) as PowerAction[]).map((a) => {
                const A = ACTIONS[a];
                return (
                  <button key={a} onClick={() => setConfirm(a)} disabled={act.isPending} className="inline-flex items-center gap-2 rounded-xl border border-border bg-background/40 px-3 py-2 text-sm font-medium transition-colors hover:border-primary/40 disabled:opacity-50">
                    <A.icon className={cn('h-4 w-4', A.tone)} /> {A.label}
                  </button>
                );
              })}
            {can('kvm') && (
              <button onClick={() => consoleLink.mutate()} disabled={consoleLink.isPending} className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground glow disabled:opacity-60">
                {consoleLink.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Monitor className="h-4 w-4" />} Open console
              </button>
            )}
          </div>
        </div>
        <dl className="relative mt-6 grid grid-cols-2 gap-4 border-t border-border/70 pt-4 sm:grid-cols-4">
          {[
            ['IP address', s.ipAddress ?? '—'],
            ['Serial', s.serialNumber ?? '—'],
            ['Data center', s.datacenter ?? '—'],
            ['Last seen', s.lastSeenAt ? formatDistanceToNow(new Date(s.lastSeenAt), { addSuffix: true }) : '—'],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{k}</dt>
              <dd className="mt-1 font-mono text-sm">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      {can('hardware') && (
        <section className="rounded-2xl border border-border bg-card p-6">
          <h2 className="text-sm font-semibold">Hardware</h2>
          {s.hardware ? (
            <>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <Box icon={Cpu} label="Processors" value={s.hardware.cores ? `${s.hardware.cores} cores` : '—'} sub={s.hardware.cpu ?? ''} />
                <Box icon={MemoryStick} label="Memory" value={gb(s.hardware.ramGB)} sub={s.hardware.memory ?? ''} />
                <Box icon={HardDrive} label="Storage" value={gb(s.hardware.storageGB)} sub={`${s.hardware.drives} drive${s.hardware.drives === 1 ? '' : 's'}`} />
              </div>
              {s.hardwareReadAt && <p className="mt-3 text-xs text-muted-foreground">Read from the server on {format(new Date(s.hardwareReadAt), 'dd MMM yyyy, HH:mm')}</p>}
            </>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">Hardware details are not available yet.</p>
          )}
        </section>
      )}

      <Dialog.Root open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" />
          <Dialog.Content className="dark fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-popover p-6 text-foreground shadow-2xl">
            {confirm && (
              <>
                <Dialog.Title className="text-lg font-semibold">{ACTIONS[confirm].label}</Dialog.Title>
                <Dialog.Description className="mt-2 text-sm text-muted-foreground">
                  {ACTIONS[confirm].confirm} ({s.hostname})
                </Dialog.Description>
                <div className="mt-6 flex justify-end gap-2">
                  <Dialog.Close className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</Dialog.Close>
                  <button onClick={() => act.mutate(confirm)} disabled={act.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">
                    {act.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Yes, {ACTIONS[confirm].label.toLowerCase()}
                  </button>
                </div>
              </>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

function Box({ icon: Icon, label, value, sub }: { icon: React.ElementType; label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border border-border/70 bg-background/30 p-4">
      <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-muted-foreground">
        <Icon className="h-3.5 w-3.5" /> {label}
      </p>
      <p className="mt-1.5 text-xl font-bold tabular-nums">{value}</p>
      <p className="mt-0.5 truncate text-xs text-muted-foreground" title={sub}>
        {sub}
      </p>
    </div>
  );
}
