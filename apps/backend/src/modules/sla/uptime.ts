/** One recorded status change of a server. */
export interface StatusChange {
  at: Date;
  from: string;
  to: string;
}

export interface Outage {
  start: Date;
  end: Date;
  minutes: number;
  /** Still down at the end of the period */
  ongoing: boolean;
}

export interface Uptime {
  /** Minutes the server was watched in the period (after it was added) */
  watchedMinutes: number;
  downMinutes: number;
  maintenanceMinutes: number;
  degradedMinutes: number;
  /** Up time as a share of watched time minus planned maintenance; null when nothing was watched */
  percent: number | null;
  outages: Outage[];
}

const DOWN = new Set(['OFFLINE', 'CRITICAL']);
const minutes = (a: Date, b: Date) => Math.max(0, (b.getTime() - a.getTime()) / 60_000);
const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * Availability of one server between `from` and `to` from its status changes. The status at `from` is the
 * `to` of the last change before it (or the `from` of the first change inside the period, or `fallback`).
 * Down = OFFLINE or CRITICAL; MAINTENANCE is planned and left out of the percentage.
 */
export function computeUptime(changes: StatusChange[], period: { from: Date; to: Date }, opts: { fallback: string; createdAt?: Date }): Uptime {
  const start = opts.createdAt && opts.createdAt > period.from ? opts.createdAt : period.from;
  const end = period.to;
  const empty: Uptime = { watchedMinutes: 0, downMinutes: 0, maintenanceMinutes: 0, degradedMinutes: 0, percent: null, outages: [] };
  if (end <= start) return empty;

  const sorted = [...changes].sort((a, b) => a.at.getTime() - b.at.getTime());
  const before = sorted.filter((c) => c.at <= start);
  const inside = sorted.filter((c) => c.at > start && c.at < end);
  let status = before.length ? before[before.length - 1].to : inside.length ? inside[0].from : opts.fallback;

  const out: Uptime = { ...empty, outages: [] };
  let cursor = start;
  let outageStart: Date | null = DOWN.has(status) ? start : null;
  const account = (until: Date) => {
    const m = minutes(cursor, until);
    out.watchedMinutes += m;
    if (DOWN.has(status)) out.downMinutes += m;
    else if (status === 'MAINTENANCE') out.maintenanceMinutes += m;
    else if (status === 'DEGRADED') out.degradedMinutes += m;
  };
  for (const c of inside) {
    account(c.at);
    const wasDown = DOWN.has(status);
    status = c.to;
    const isDown = DOWN.has(status);
    if (!wasDown && isDown) outageStart = c.at;
    if (wasDown && !isDown && outageStart) {
      out.outages.push({ start: outageStart, end: c.at, minutes: round(minutes(outageStart, c.at), 1), ongoing: false });
      outageStart = null;
    }
    cursor = c.at;
  }
  account(end);
  if (outageStart) out.outages.push({ start: outageStart, end, minutes: round(minutes(outageStart, end), 1), ongoing: true });

  const counted = out.watchedMinutes - out.maintenanceMinutes;
  out.percent = counted > 0 ? round(((counted - out.downMinutes) / counted) * 100) : null;
  out.watchedMinutes = round(out.watchedMinutes, 1);
  out.downMinutes = round(out.downMinutes, 1);
  out.maintenanceMinutes = round(out.maintenanceMinutes, 1);
  out.degradedMinutes = round(out.degradedMinutes, 1);
  return out;
}

/** "3 h 25 min", "45 min", "2 d 4 h" */
export function duration(mins: number): string {
  const m = Math.round(mins);
  if (m < 60) return `${m} min`;
  if (m < 1440) return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
  return `${Math.floor(m / 1440)} d${Math.floor((m % 1440) / 60) ? ` ${Math.floor((m % 1440) / 60)} h` : ''}`;
}

/** Calendar month in IST as a UTC period: "2026-10" → 2026-09-30T18:30Z .. 2026-10-31T18:30Z */
export function monthPeriod(month: string): { from: Date; to: Date } {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) throw new Error('Month must look like 2026-10');
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const ist = 5.5 * 3_600_000;
  return { from: new Date(Date.UTC(y, mo - 1, 1) - ist), to: new Date(Date.UTC(y, mo, 1) - ist) };
}
