import { agentFindings, backupFinding, certFinding, diffFindings, diskFinding, HOUR, jobFindings, queueFinding } from './health-checks';

const now = new Date('2026-10-29T12:00:00Z');
const ago = (h: number) => new Date(now.getTime() - h * HOUR);

describe('IronWatch self-monitoring', () => {
  it('backups: fine when recent, warning when late, critical when missing or far too old', () => {
    expect(backupFinding({ mtime: ago(5), size: 5e6, name: 'a.dump' }, 26, now)).toBeNull();
    expect(backupFinding({ mtime: ago(30), size: 5e6, name: 'a.dump' }, 26, now)).toEqual(expect.objectContaining({ severity: 'WARNING', title: 'Last database backup is 30 hours old' }));
    expect(backupFinding({ mtime: ago(24 * 5), size: 5e6, name: 'a.dump' }, 26, now)?.severity).toBe('CRITICAL');
    expect(backupFinding(null, 26, now)?.severity).toBe('CRITICAL');
    expect(backupFinding({ mtime: ago(1), size: 10, name: 'a.dump' }, 26, now)?.title).toBe('Last database backup is empty');
  });

  it('disk: warns under 10 % or 5 GB free, critical under 3 % or 1 GB', () => {
    expect(diskFinding('data', { free: 200e9, total: 500e9 })).toBeNull();
    expect(diskFinding('data', { free: 30e9, total: 500e9 })?.severity).toBe('WARNING');
    expect(diskFinding('data', { free: 4e9, total: 30e9 })?.severity).toBe('WARNING');
    expect(diskFinding('data', { free: 10e9, total: 500e9 })?.severity).toBe('CRITICAL');
    expect(diskFinding('data', { free: 0, total: 0 })).toBeNull();
  });

  it('certificate: warns 14 days ahead, critical in the last 3 days and after expiry', () => {
    expect(certFinding(new Date(now.getTime() + 60 * 24 * HOUR), 'x', now)).toBeNull();
    expect(certFinding(new Date(now.getTime() + 10 * 24 * HOUR), 'x', now)?.severity).toBe('WARNING');
    expect(certFinding(new Date(now.getTime() + 24 * HOUR), 'x', now)?.severity).toBe('CRITICAL');
    expect(certFinding(new Date(now.getTime() - HOUR), 'x', now)?.title).toBe('HTTPS certificate has expired');
  });

  it('jobs: failing jobs and a stopped health-check scheduler, not right after start', () => {
    const jobs = [
      { name: 'Weekly report', schedule: 'Monday', lastError: 'No channel', runs: 1 },
      { name: 'Health checks: queue all servers', schedule: 'every 5 min', lastEnd: new Date(now.getTime() - 40 * 60_000), runs: 9 },
    ];
    expect(jobFindings(jobs, 2 * HOUR, now).map((f) => f.id)).toEqual(['job:Weekly report', 'monitoring-stopped']);
    expect(jobFindings(jobs, 5 * 60_000, now).map((f) => f.id)).toEqual(['job:Weekly report']);
    expect(jobFindings([{ ...jobs[1], lastEnd: new Date(now.getTime() - 60_000) }], 2 * HOUR, now)).toEqual([]);
  });

  it('queue: Redis down is critical; a long backlog is a warning', () => {
    expect(queueFinding(null, 10, 'connect ECONNREFUSED')?.severity).toBe('CRITICAL');
    expect(queueFinding(50, 10)).toBeNull();
    expect(queueFinding(250, 10)?.severity).toBe('WARNING');
    expect(queueFinding(250, 100)).toBeNull();
  });

  it('DC agents: only agents with servers, away longer than 10 minutes, and not right after a restart', () => {
    const agents = [
      { id: 'a1', organizationId: 'o1', name: 'Sector 80', online: false, lastSeenAt: new Date(now.getTime() - 30 * 60_000), assets: 12 },
      { id: 'a2', organizationId: 'o1', name: 'Blip', online: false, lastSeenAt: new Date(now.getTime() - 2 * 60_000), assets: 3 },
      { id: 'a3', organizationId: 'o1', name: 'Spare', online: false, lastSeenAt: null, assets: 0 },
      { id: 'a4', organizationId: 'o1', name: 'Up', online: true, lastSeenAt: now, assets: 5 },
    ];
    expect(agentFindings(agents, HOUR, now).map((f) => [f.id, f.orgId])).toEqual([['agent:a1', 'o1']]);
    expect(agentFindings(agents, 60_000, now)).toEqual([]);
  });

  it('announces a problem once, again only when it gets worse, and says when it is fixed', () => {
    const f = { id: 'backup', orgId: null, severity: 'WARNING' as const, title: 'Late', detail: '' };
    const r1 = diffFindings({}, [f], now);
    expect(r1.opened).toHaveLength(1);
    const r2 = diffFindings(r1.next, [f], now);
    expect(r2.opened).toHaveLength(0);
    expect(r2.next.backup.since).toBe(r1.next.backup.since);
    const r3 = diffFindings(r2.next, [{ ...f, severity: 'CRITICAL' }], now);
    expect(r3.opened).toHaveLength(1);
    const r4 = diffFindings(r3.next, [], now);
    expect(r4.resolved).toEqual([expect.objectContaining({ id: 'backup', title: 'Late' })]);
    expect(r4.next).toEqual({});
  });
});
