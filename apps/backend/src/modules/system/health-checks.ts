/**
 * IronWatch watching itself: each check returns findings (problems). A finding that appears is announced once; when
 * it is gone the "fixed" notice follows. Pure functions here, the gathering is in HealthWatchService.
 */

export type HealthSeverity = 'WARNING' | 'CRITICAL';

export interface Finding {
  /** Stable id, e.g. "backup" or "agent:<id>" */
  id: string;
  /** null = IronWatch itself (super admins), otherwise the organization it concerns */
  orgId: string | null;
  severity: HealthSeverity;
  title: string;
  detail: string;
  /** Page to fix it */
  link?: string;
}

export interface Stored {
  orgId: string | null;
  severity: HealthSeverity;
  title: string;
  since: string;
}

export const HOUR = 3_600_000;

const hours = (ms: number) => (ms < 2 * HOUR ? `${Math.round(ms / 60_000)} minutes` : ms < 72 * HOUR ? `${Math.round(ms / HOUR)} hours` : `${Math.round(ms / (24 * HOUR))} days`);

export function backupFinding(newest: { mtime: Date; size: number; name: string } | null, maxAgeHours: number, now = new Date()): Finding | null {
  if (!newest) return { id: 'backup', orgId: null, severity: 'CRITICAL', title: 'No database backup found', detail: 'The backup folder has no IronWatch database backup. Check the db-backup service on the server.' };
  const age = now.getTime() - newest.mtime.getTime();
  if (newest.size < 1024) return { id: 'backup', orgId: null, severity: 'CRITICAL', title: 'Last database backup is empty', detail: `${newest.name} is ${newest.size} bytes. Check the db-backup service.` };
  if (age > maxAgeHours * HOUR) {
    return {
      id: 'backup',
      orgId: null,
      severity: age > 3 * maxAgeHours * HOUR ? 'CRITICAL' : 'WARNING',
      title: `Last database backup is ${hours(age)} old`,
      detail: `Newest backup: ${newest.name}. Backups should be at most ${maxAgeHours} hours old; check the db-backup service on the server.`,
    };
  }
  return null;
}

export function diskFinding(label: string, s: { free: number; total: number }): Finding | null {
  if (!s.total) return null;
  const pct = (s.free / s.total) * 100;
  const gb = s.free / 1e9;
  if (pct >= 10 && gb >= 5) return null;
  return {
    id: `disk:${label}`,
    orgId: null,
    severity: pct < 3 || gb < 1 ? 'CRITICAL' : 'WARNING',
    title: `Disk almost full: ${label}`,
    detail: `${gb.toFixed(1)} GB free (${pct.toFixed(1)} %). When it is full, IronWatch cannot store readings, recordings or backups.`,
  };
}

export function certFinding(validTo: Date, host: string, now = new Date()): Finding | null {
  const left = validTo.getTime() - now.getTime();
  if (left > 14 * 24 * HOUR) return null;
  return {
    id: 'certificate',
    orgId: null,
    severity: left < 3 * 24 * HOUR ? 'CRITICAL' : 'WARNING',
    title: left <= 0 ? 'HTTPS certificate has expired' : `HTTPS certificate expires in ${hours(left)}`,
    detail: `The certificate of ${host} is valid until ${validTo.toISOString().slice(0, 10)}. Browsers and the Android app refuse IronWatch once it expires.`,
  };
}

export interface JobInfo {
  name: string;
  schedule: string;
  lastError?: string;
  lastEnd?: Date;
  runs: number;
}

/** Failing scheduled jobs, and the health-check scheduler not having run for a while. */
export function jobFindings(jobs: JobInfo[], uptimeMs: number, now = new Date()): Finding[] {
  const out: Finding[] = [];
  for (const j of jobs) {
    if (j.lastError) {
      out.push({ id: `job:${j.name}`, orgId: null, severity: 'WARNING', title: `Background job failing: ${j.name}`, detail: `Last run failed: ${j.lastError.slice(0, 300)}`, link: '/tools' });
    }
  }
  const sched = jobs.find((j) => j.name === 'Health checks: queue all servers');
  const quiet = sched?.lastEnd ? now.getTime() - sched.lastEnd.getTime() : uptimeMs;
  if (uptimeMs > 20 * 60_000 && quiet > 20 * 60_000) {
    out.push({ id: 'monitoring-stopped', orgId: null, severity: 'CRITICAL', title: 'Server health checks stopped', detail: `No health check round has finished for ${hours(quiet)}: alerts about servers are not raised. Restart the backend.`, link: '/tools' });
  }
  return out;
}

export function queueFinding(waiting: number | null, assets: number, error?: string): Finding | null {
  if (error) return { id: 'queue', orgId: null, severity: 'CRITICAL', title: 'Work queue (Redis) not reachable', detail: `${error}. Health checks, discovery and firmware updates do not run.`, link: '/tools' };
  if (waiting != null && waiting > Math.max(200, assets * 3)) {
    return { id: 'queue', orgId: null, severity: 'WARNING', title: 'Health checks are falling behind', detail: `${waiting} server checks are waiting in the queue (${assets} servers). Slow or unreachable BMCs may be holding it up.`, link: '/tools' };
  }
  return null;
}

/** DC agents with servers that have been away longer than the grace time (deploys and short network drops are not reported). */
export function agentFindings(agents: Array<{ id: string; organizationId: string; name: string; online: boolean; lastSeenAt: Date | null; assets: number }>, uptimeMs: number, now = new Date(), graceMs = 10 * 60_000): Finding[] {
  if (uptimeMs < graceMs) return [];
  return agents
    .filter((a) => !a.online && a.assets > 0 && (!a.lastSeenAt || now.getTime() - a.lastSeenAt.getTime() > graceMs))
    .map((a) => ({
      id: `agent:${a.id}`,
      orgId: a.organizationId,
      severity: 'CRITICAL' as const,
      title: `DC agent offline: ${a.name}`,
      detail: `${a.name} has not been connected ${a.lastSeenAt ? `for ${hours(now.getTime() - a.lastSeenAt.getTime())}` : 'yet'}. Its ${a.assets} server${a.assets === 1 ? '' : 's'} cannot be checked or controlled until it is back.`,
      link: '/agents',
    }));
}

/** What changed since the last round: new problems, fixed problems (or a severity raised), and the state to keep. */
export function diffFindings(prev: Record<string, Stored>, now: Finding[], at = new Date()) {
  const next: Record<string, Stored> = {};
  const opened: Finding[] = [];
  for (const f of now) {
    const before = prev[f.id];
    next[f.id] = { orgId: f.orgId, severity: f.severity, title: f.title, since: before?.since ?? at.toISOString() };
    if (!before || (before.severity === 'WARNING' && f.severity === 'CRITICAL')) opened.push(f);
  }
  const resolved = Object.entries(prev)
    .filter(([id]) => !next[id])
    .map(([id, s]) => ({ id, ...s }));
  return { opened, resolved, next };
}
