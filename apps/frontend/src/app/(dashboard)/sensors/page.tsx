'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import { AlertTriangle, Fan, Gauge, Loader2, Thermometer, Zap } from 'lucide-react';
import { apiGet } from '@/lib/api';
import { cn } from '@/lib/utils';
import { inputCls } from '@/components/locations/locations-shared';

type Kind = 'temperature' | 'fan' | 'power' | 'voltage';
interface Sensor {
  assetId: string;
  hostname: string | null;
  location: string | null;
  kind: Kind;
  type: string;
  name: string;
  value: number;
  unit: string | null;
  status: string | null;
  problem: 'critical' | 'warning' | null;
  at: string;
}
interface Response {
  sensors: Sensor[];
  summary: { servers: number; readings: number; critical: number; warning: number; hottestInlet: Sensor | null; notReporting: number };
}

const KINDS: Array<['' | Kind, string, React.ElementType]> = [
  ['', 'All', Gauge],
  ['temperature', 'Temperature', Thermometer],
  ['fan', 'Fans', Fan],
  ['power', 'Power', Zap],
  ['voltage', 'Voltage', Gauge],
];

export default function SensorsPage() {
  const [kind, setKind] = useState<'' | Kind>('');
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [q, setQ] = useState('');
  const { data, isLoading } = useQuery({ queryKey: ['sensors', kind], queryFn: () => apiGet<Response>('/sensors', { kind: kind || undefined }), refetchInterval: 60_000 });
  const rows = useMemo(
    () =>
      (data?.sensors ?? []).filter((s) => (!onlyProblems || s.problem) && (!q.trim() || `${s.hostname} ${s.name} ${s.location}`.toLowerCase().includes(q.trim().toLowerCase()))),
    [data, onlyProblems, q],
  );
  const s = data?.summary;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Thermometer className="h-6 w-6 text-primary" /> Sensors
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">Latest temperature, fan, power and voltage readings from every server&apos;s BMC (checked every 5 minutes). Problems are listed first.</p>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Servers reporting" value={s ? String(s.servers) : '—'} sub={s?.notReporting ? `${s.notReporting} not reporting` : 'all reporting'} />
        <Tile label="Critical" value={s ? String(s.critical) : '—'} tone={s?.critical ? 'bad' : undefined} sub="readings" />
        <Tile label="Warning" value={s ? String(s.warning) : '—'} tone={s?.warning ? 'warn' : undefined} sub="readings" />
        <Tile label="Hottest intake air" value={s?.hottestInlet ? `${s.hottestInlet.value} °C` : '—'} sub={s?.hottestInlet?.hostname ?? 'no inlet sensors'} />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-1 rounded-lg border border-border bg-card p-1" role="tablist" aria-label="Sensor kind">
          {KINDS.map(([k, label, Icon]) => (
            <button key={k || 'all'} role="tab" aria-selected={kind === k} onClick={() => setKind(k)} className={cn('inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm', kind === k ? 'bg-primary/15 font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}>
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>
        <label htmlFor="sensor-problems" className="inline-flex items-center gap-2 text-sm">
          <input id="sensor-problems" type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} /> Only problems
        </label>
        <input id="sensor-search" aria-label="Search sensors" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search server, sensor or location" className={cn(inputCls, 'max-w-xs')} />
      </div>

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-5 py-3 font-medium">Server</th>
                <th className="px-3 py-3 font-medium">Sensor</th>
                <th className="px-3 py-3 text-right font-medium">Reading</th>
                <th className="px-3 py-3 font-medium">State</th>
                <th className="px-3 py-3 font-medium">Read</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={5} className="px-5 py-6 text-muted-foreground">
                    <Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading…
                  </td>
                </tr>
              ) : !rows.length ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-muted-foreground">
                    {onlyProblems ? 'No problems right now.' : 'No readings in the last 15 minutes. Servers need BMC credentials for monitoring.'}
                  </td>
                </tr>
              ) : (
                rows.slice(0, 1000).map((r, i) => (
                  <tr key={`${r.assetId}-${r.type}-${r.name}-${i}`} className={cn('border-b border-border/60 last:border-0', r.problem === 'critical' && 'bg-red-500/5', r.problem === 'warning' && 'bg-amber-500/5')}>
                    <td className="px-5 py-2">
                      <Link href={`/assets/${r.assetId}`} className="font-medium hover:text-primary">
                        {r.hostname}
                      </Link>
                      {r.location && <span className="block text-xs text-muted-foreground">{r.location}</span>}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">{r.name}</td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums">
                      {r.value} {r.unit}
                    </td>
                    <td className="px-3 py-2">
                      {r.problem ? (
                        <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold', r.problem === 'critical' ? 'border-red-500/40 text-red-300' : 'border-amber-500/40 text-amber-300')}>
                          <AlertTriangle className="h-3 w-3" /> {r.problem === 'critical' ? 'Critical' : 'Warning'}
                        </span>
                      ) : (
                        <span className="text-xs text-emerald-400">OK</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">{formatDistanceToNow(new Date(r.at), { addSuffix: true })}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
      <p className="text-xs text-muted-foreground">Limits used when the BMC does not say: intake air 32 °C warning / 40 °C critical, CPU 85 / 95 °C, exhaust 60 / 70 °C, fan at 0 RPM.</p>
    </div>
  );
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: 'bad' | 'warn' }) {
  return (
    <div className={cn('rounded-xl border bg-card p-4', tone === 'bad' ? 'border-red-500/40' : tone === 'warn' ? 'border-amber-500/40' : 'border-border')}>
      <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className={cn('mt-1 text-2xl font-bold tabular-nums', tone === 'bad' && 'text-red-400', tone === 'warn' && 'text-amber-400')}>{value}</p>
      <p className="truncate text-xs text-muted-foreground">{sub}</p>
    </div>
  );
}
