'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, formatDistanceToNowStrict } from 'date-fns';
import { CalendarClock, Plus, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { apiGet, apiPost } from '@/lib/api';
import { EmptyState } from '@/components/ui/empty-state';
import { MaintenanceDialog } from '@/components/maintenance/maintenance-dialog';

interface Window {
  id: string;
  title: string;
  notes: string | null;
  startsAt: string;
  endsAt: string;
  scopeType: string;
  scopeValues: string[];
  createdByName: string | null;
  cancelledAt: string | null;
  servers: number;
  names?: string[];
  state: 'active' | 'planned' | 'finished' | 'cancelled';
}

const STATE = {
  active: { label: 'In progress', cls: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300' },
  planned: { label: 'Planned', cls: 'border-border bg-muted text-foreground' },
  finished: { label: 'Finished', cls: 'border-border text-muted-foreground' },
  cancelled: { label: 'Cancelled', cls: 'border-border text-muted-foreground line-through' },
};

function scopeText(w: Window) {
  const v = w.scopeValues.join(', ');
  switch (w.scopeType) {
    case 'all':
      return 'All servers';
    case 'datacenter':
      return `Data center ${v}`;
    case 'rack':
      return `Rack ${v}`;
    case 'tag':
      return `Tag ${v}`;
    case 'customer':
      return 'Servers of a customer';
    default:
      return `${(w.names ?? []).slice(0, 5).join(', ')}${w.scopeValues.length > 5 ? ` and ${w.scopeValues.length - 5} more` : ''}`;
  }
}

const range = (w: Window) => `${format(new Date(w.startsAt), 'EEE d MMM, HH:mm')} → ${format(new Date(w.endsAt), new Date(w.endsAt).toDateString() === new Date(w.startsAt).toDateString() ? 'HH:mm' : 'EEE d MMM, HH:mm')}`;

/** Planned work: while a window is on, alerts for its servers are not raised or sent. */
export default function MaintenancePage() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [showPast, setShowPast] = useState(false);
  const { data: current, isLoading } = useQuery({ queryKey: ['maintenance', 'current'], queryFn: () => apiGet<Window[]>('/maintenance'), refetchInterval: 60_000 });
  const { data: past } = useQuery({ queryKey: ['maintenance', 'past'], queryFn: () => apiGet<Window[]>('/maintenance', { when: 'past' }), enabled: showPast });
  const end = useMutation({
    mutationFn: (w: Window) => apiPost(`/maintenance/${w.id}/end`),
    onSuccess: (_, w) => {
      qc.invalidateQueries({ queryKey: ['maintenance'] });
      toast.success(w.state === 'active' ? 'Maintenance ended: alerts are on again' : 'Planned maintenance cancelled');
    },
  });

  const Row = ({ w }: { w: Window }) => (
    <li className="flex flex-wrap items-start gap-3 px-4 py-3.5">
      <span className={`mt-0.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATE[w.state].cls}`}>{STATE[w.state].label}</span>
      <div className="min-w-0 flex-1">
        <div className="font-medium text-foreground">{w.title}</div>
        <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
          {range(w)}
          {w.state === 'active' && ` · ends in ${formatDistanceToNowStrict(new Date(w.endsAt))}`}
          {w.state === 'planned' && ` · starts in ${formatDistanceToNowStrict(new Date(w.startsAt))}`}
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">
          {scopeText(w)}
          {w.scopeType !== 'assets' && ` · ${w.servers} server${w.servers === 1 ? '' : 's'}`}
          {w.createdByName && ` · by ${w.createdByName}`}
        </div>
        {w.notes && <p className="mt-1 text-xs text-foreground/80">{w.notes}</p>}
      </div>
      {(w.state === 'active' || w.state === 'planned') && (
        <button
          onClick={() => end.mutate(w)}
          disabled={end.isPending}
          className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50"
        >
          {w.state === 'active' ? 'End now' : 'Cancel'}
        </button>
      )}
    </li>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Maintenance</h1>
          <p className="text-sm text-muted-foreground">Pause alerts during planned work. When a window ends and a problem is still there, the alert fires as usual.</p>
        </div>
        <button onClick={() => setOpen(true)} className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
          <Plus className="h-4 w-4" /> Plan maintenance
        </button>
      </div>

      {isLoading ? null : !current?.length ? (
        <EmptyState icon={Wrench} title="No maintenance planned" description="Plan a window before working on servers so nobody is woken up by expected alerts." />
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {current.map((w) => (
            <Row key={w.id} w={w} />
          ))}
        </ul>
      )}

      <div>
        <button onClick={() => setShowPast((s) => !s)} className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
          <CalendarClock className="h-4 w-4" /> {showPast ? 'Hide' : 'Show'} finished and cancelled
        </button>
        {showPast && (
          <ul className="mt-3 divide-y divide-border rounded-xl border border-border bg-card">
            {past?.length ? past.map((w) => <Row key={w.id} w={w} />) : <li className="px-4 py-3 text-sm text-muted-foreground">Nothing yet.</li>}
          </ul>
        )}
      </div>

      <MaintenanceDialog open={open} onOpenChange={setOpen} />
    </div>
  );
}
