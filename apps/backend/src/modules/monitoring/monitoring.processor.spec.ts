import { nextStatus } from './monitoring.processor';

describe('status after a health check', () => {
  const now = Date.parse('2026-10-31T15:16:46Z');
  const grace = 300 * 1.5 * 1000 + 30_000; // 5-minute checks: 8 minutes
  const minutesAgo = (m: number) => new Date(now - m * 60_000);

  it('answers: online, or degraded with a critical sensor', () => {
    expect(nextStatus({ previous: 'OFFLINE', reachable: true, critical: false, lastSeenAt: minutesAgo(30), graceMs: grace, now })).toBe('ONLINE');
    expect(nextStatus({ previous: 'ONLINE', reachable: true, critical: true, lastSeenAt: minutesAgo(5), graceMs: grace, now })).toBe('DEGRADED');
  });

  it('one missed check keeps the server online (the 10.12.14.58 flapping)', () => {
    // Seen at the check 5 minutes ago, no answer now: still ONLINE, no alert
    expect(nextStatus({ previous: 'ONLINE', reachable: false, critical: false, lastSeenAt: minutesAgo(5), graceMs: grace, now })).toBe('ONLINE');
    expect(nextStatus({ previous: 'DEGRADED', reachable: false, critical: false, lastSeenAt: minutesAgo(5), graceMs: grace, now })).toBe('DEGRADED');
  });

  it('two missed checks in a row make it offline', () => {
    expect(nextStatus({ previous: 'ONLINE', reachable: false, critical: false, lastSeenAt: minutesAgo(10), graceMs: grace, now })).toBe('OFFLINE');
  });

  it('a server never seen, or already offline, is offline at once', () => {
    expect(nextStatus({ previous: 'UNKNOWN', reachable: false, critical: false, lastSeenAt: null, graceMs: grace, now })).toBe('OFFLINE');
    expect(nextStatus({ previous: 'OFFLINE', reachable: false, critical: false, lastSeenAt: minutesAgo(1), graceMs: grace, now })).toBe('OFFLINE');
  });

  it('maintenance is never changed by a check', () => {
    expect(nextStatus({ previous: 'MAINTENANCE', reachable: true, critical: false, lastSeenAt: null, graceMs: grace, now })).toBe('MAINTENANCE');
    expect(nextStatus({ previous: 'MAINTENANCE', reachable: false, critical: false, lastSeenAt: null, graceMs: grace, now })).toBe('MAINTENANCE');
  });
});
