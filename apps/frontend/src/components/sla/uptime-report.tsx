'use client';

import { Fragment, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Activity, ChevronDown, Download, FileSpreadsheet, FileText, Loader2 } from 'lucide-react';
import { api, apiGet } from '@/lib/api';
import { cn } from '@/lib/utils';

interface SlaServer {
  id: string;
  hostname: string;
  customer: string | null;
  percent: number | null;
  downMinutes: number;
  maintenanceMinutes: number;
  outages: Array<{ start: string; end: string; minutes: number; ongoing: boolean }>;
  longestMinutes: number;
}
interface SlaReport {
  month: string;
  partial: boolean;
  average: number | null;
  servers: SlaServer[];
}

/** The last 12 months as "2026-10", newest first (Indian calendar). */
function recentMonths() {
  const now = new Date(Date.now() + 5.5 * 3_600_000);
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    return {
      value: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`,
      label: d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    };
  });
}

export function duration(mins: number) {
  const m = Math.round(mins);
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
  const h = Math.floor((m % 1440) / 60);
  return `${Math.floor(m / 1440)} d${h ? ` ${h} h` : ''}`;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });

/** Colour of an availability figure against the usual 99.9 % hosting SLA. */
function tone(p: number | null) {
  if (p === null) return { text: 'text-muted-foreground', bar: 'bg-muted-foreground/40' };
  if (p >= 99.9) return { text: 'text-emerald-400', bar: 'bg-emerald-500' };
  if (p >= 99) return { text: 'text-amber-400', bar: 'bg-amber-500' };
  return { text: 'text-red-400', bar: 'bg-red-500' };
}

/**
 * Monthly uptime per server with PDF / Excel / CSV export. Used by staff (with an optional customer filter)
 * and in the customer portal, where the backend limits the list to the customer's own servers.
 */
export function UptimeReport({ customers }: { customers?: Array<{ id: string; name: string }> }) {
  const months = useMemo(recentMonths, []);
  const [month, setMonth] = useState(months[0].value);
  const [customerId, setCustomerId] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const params = { month, ...(customerId ? { customerId } : {}) };
  const { data, isLoading, isError } = useQuery({
    queryKey: ['sla', month, customerId],
    queryFn: () => apiGet<SlaReport>('/sla', params),
  });

  const download = async (format: 'pdf' | 'xlsx' | 'csv') => {
    setBusy(format);
    try {
      const res = await api.get('/sla/export', { params: { ...params, format }, responseType: 'blob', timeout: 120_000 });
      const name = String(res.headers['content-disposition'] ?? '').match(/filename="([^"]+)"/)?.[1] ?? `uptime-${month}.${format}`;
      const url = URL.createObjectURL(res.data as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      toast.error('Could not create the uptime report. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const avg = tone(data?.average ?? null);
  const totalOutages = data?.servers.reduce((s, r) => s + r.outages.length, 0) ?? 0;

  return (
    <section className="rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-5">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Activity className="h-4.5 w-4.5" />
        </span>
        <div className="mr-auto">
          <h2 className="text-sm font-semibold text-foreground">Uptime report</h2>
          <p className="text-xs text-muted-foreground">Availability per server, measured from the 5-minute checks. Planned maintenance is not counted as downtime.</p>
        </div>
        <select id="sla-month" aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)} className="h-9 rounded-lg border border-border bg-background px-2 text-sm">
          {months.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>
        {customers && customers.length > 0 && (
          <select id="sla-customer" aria-label="Customer" value={customerId} onChange={(e) => setCustomerId(e.target.value)} className="h-9 rounded-lg border border-border bg-background px-2 text-sm">
            <option value="">All customers</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
        <div className="flex gap-2">
          {(
            [
              ['pdf', 'PDF', FileText],
              ['xlsx', 'Excel', FileSpreadsheet],
              ['csv', 'CSV', Download],
            ] as const
          ).map(([f, label, Icon]) => (
            <button
              key={f}
              onClick={() => download(f)}
              disabled={!!busy || !data?.servers.length}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50',
                f === 'pdf' ? 'bg-primary text-primary-foreground hover:opacity-90' : 'border border-border text-foreground hover:bg-muted',
              )}
            >
              {busy === f ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />} {label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Working out the uptime…
        </div>
      ) : isError || !data ? (
        <p className="p-6 text-sm text-muted-foreground">The uptime report could not be loaded. Refresh the page to try again.</p>
      ) : !data.servers.length ? (
        <p className="p-6 text-sm text-muted-foreground">No servers to report on for this choice.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-px bg-border sm:grid-cols-3">
            <div className="bg-card p-4">
              <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Average uptime</p>
              <p className={cn('mt-1 text-2xl font-bold tabular-nums', avg.text)}>{data.average === null ? '—' : `${data.average.toFixed(3)}%`}</p>
            </div>
            <div className="bg-card p-4">
              <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Outages</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-foreground">{totalOutages}</p>
            </div>
            <div className="col-span-2 bg-card p-4 sm:col-span-1">
              <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Period</p>
              <p className="mt-1 text-sm font-medium text-foreground">
                {months.find((m) => m.value === data.month)?.label ?? data.month}
                {data.partial && <span className="ml-2 rounded bg-primary/10 px-1.5 py-0.5 text-[11px] text-primary">so far</span>}
              </p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-y border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-5 py-2 font-medium">Server</th>
                  <th className="px-3 py-2 font-medium">Uptime</th>
                  <th className="px-3 py-2 text-right font-medium">Downtime</th>
                  <th className="px-3 py-2 text-right font-medium">Outages</th>
                  <th className="px-3 py-2 text-right font-medium">Longest</th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody>
                {data.servers.map((s) => {
                  const t = tone(s.percent);
                  const expanded = open === s.id;
                  return (
                    <Fragment key={s.id}>
                      <tr
                        className={cn('border-b border-border/60', s.outages.length && 'cursor-pointer hover:bg-muted/40')}
                        onClick={() => s.outages.length && setOpen(expanded ? null : s.id)}
                      >
                        <td className="px-5 py-2.5">
                          <p className="font-medium text-foreground">{s.hostname}</p>
                          {s.customer && <p className="text-xs text-muted-foreground">{s.customer}</p>}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-2">
                            <span className={cn('w-20 tabular-nums font-semibold', t.text)}>{s.percent === null ? 'not watched' : `${s.percent.toFixed(3)}%`}</span>
                            <span className="hidden h-1.5 w-24 overflow-hidden rounded-full bg-muted sm:block">
                              {/* the bar shows the 95-100 % band, where SLAs live */}
                              <span className={cn('block h-full', t.bar)} style={{ width: `${s.percent === null ? 0 : Math.max(2, (s.percent - 95) * 20)}%` }} />
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-foreground">{s.downMinutes ? duration(s.downMinutes) : '—'}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-foreground">{s.outages.length}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{s.longestMinutes ? duration(s.longestMinutes) : '—'}</td>
                        <td className="pr-3">{s.outages.length > 0 && <ChevronDown className={cn('h-4 w-4 text-muted-foreground transition-transform', expanded && 'rotate-180')} />}</td>
                      </tr>
                      {expanded && (
                        <tr className="border-b border-border/60 bg-muted/20">
                          <td colSpan={6} className="px-5 py-3">
                            <ul className="grid gap-1 text-xs sm:grid-cols-2">
                              {s.outages.map((o) => (
                                <li key={o.start} className="flex justify-between gap-3 tabular-nums">
                                  <span className="text-muted-foreground">
                                    {when(o.start)} → {o.ongoing ? 'still down' : when(o.end)}
                                  </span>
                                  <span className="text-red-400">{duration(o.minutes)}</span>
                                </li>
                              ))}
                            </ul>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
