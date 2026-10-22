import { computeUptime, duration, monthPeriod } from './uptime';

const t = (h: number) => new Date(Date.UTC(2026, 9, 1, 0, 0) + h * 3_600_000);
const day = { from: t(0), to: t(24) };

describe('uptime', () => {
  it('is 100% with no changes while online', () => {
    const u = computeUptime([], day, { fallback: 'ONLINE' });
    expect(u.percent).toBe(100);
    expect(u.watchedMinutes).toBe(1440);
    expect(u.outages).toEqual([]);
  });

  it('counts an outage inside the period', () => {
    const u = computeUptime(
      [
        { at: t(10), from: 'ONLINE', to: 'OFFLINE' },
        { at: t(12), from: 'OFFLINE', to: 'ONLINE' },
      ],
      day,
      { fallback: 'ONLINE' },
    );
    expect(u.downMinutes).toBe(120);
    expect(u.percent).toBe(91.667);
    expect(u.outages).toEqual([{ start: t(10), end: t(12), minutes: 120, ongoing: false }]);
  });

  it('starts from the status before the period and reports an outage still going on', () => {
    const u = computeUptime([{ at: t(-5), from: 'ONLINE', to: 'OFFLINE' }], day, { fallback: 'ONLINE' });
    expect(u.percent).toBe(0);
    expect(u.outages[0]).toMatchObject({ start: t(0), end: t(24), ongoing: true });
  });

  it('leaves planned maintenance out of the percentage and counts degraded as up', () => {
    const u = computeUptime(
      [
        { at: t(2), from: 'ONLINE', to: 'MAINTENANCE' },
        { at: t(8), from: 'MAINTENANCE', to: 'DEGRADED' },
        { at: t(9), from: 'DEGRADED', to: 'OFFLINE' },
        { at: t(10), from: 'OFFLINE', to: 'ONLINE' },
      ],
      day,
      { fallback: 'ONLINE' },
    );
    expect(u.maintenanceMinutes).toBe(360);
    expect(u.degradedMinutes).toBe(60);
    expect(u.downMinutes).toBe(60);
    expect(u.percent).toBe(94.444); // 60 down of 1080 counted minutes
  });

  it('only watches a server from the day it was added', () => {
    const u = computeUptime([], day, { fallback: 'ONLINE', createdAt: t(12) });
    expect(u.watchedMinutes).toBe(720);
    expect(computeUptime([], day, { fallback: 'ONLINE', createdAt: t(30) }).percent).toBeNull();
  });

  it('formats durations and IST months', () => {
    expect(duration(45)).toBe('45 min');
    expect(duration(205)).toBe('3 h 25 min');
    expect(duration(3120)).toBe('2 d 4 h');
    expect(monthPeriod('2026-10')).toEqual({ from: new Date('2026-09-30T18:30:00Z'), to: new Date('2026-10-31T18:30:00Z') });
  });
});
