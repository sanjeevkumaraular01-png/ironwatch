'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { format, isToday } from 'date-fns';
import { CalendarClock, Wrench } from 'lucide-react';
import { apiGet } from '@/lib/api';
import { MaintenanceDialog } from './maintenance-dialog';

interface AssetWindow {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  active: boolean;
}

const when = (d: string) => (isToday(new Date(d)) ? format(new Date(d), 'HH:mm') : format(new Date(d), 'd MMM, HH:mm'));

/** On a server's page: "In maintenance until 18:30" (or the next planned window) and a button to plan one. */
export function AssetMaintenance({ assetId, hostname }: { assetId: string; hostname: string }) {
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ['maintenance', 'asset', assetId], queryFn: () => apiGet<AssetWindow[]>(`/maintenance/assets/${assetId}`), refetchInterval: 60_000 });
  const active = data?.find((w) => w.active);
  const next = data?.find((w) => !w.active);

  return (
    <>
      {active ? (
        <span title={active.title} className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-xs font-medium text-sky-700 dark:text-sky-300">
          <Wrench className="h-3 w-3" /> Maintenance until {when(active.endsAt)}
        </span>
      ) : next ? (
        <span title={next.title} className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">
          <CalendarClock className="h-3 w-3" /> Maintenance {when(next.startsAt)}
        </span>
      ) : null}
      <button
        onClick={() => setOpen(true)}
        title="Pause alerts for planned work on this server"
        className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
      >
        <Wrench className="h-3 w-3" /> {active ? 'Extend…' : 'Maintenance…'}
      </button>
      <MaintenanceDialog open={open} onOpenChange={setOpen} preset={{ scopeType: 'assets', scopeValues: [assetId], label: hostname }} />
    </>
  );
}
