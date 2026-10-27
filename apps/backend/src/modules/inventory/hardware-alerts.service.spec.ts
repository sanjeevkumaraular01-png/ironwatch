import { HardwareAlertsService, daysUntil, describeChange, warrantyDue } from './hardware-alerts.service';

describe('hardware and warranty alerts', () => {
  const now = new Date('2026-10-21T04:00:00Z'); // 09:30 IST

  it('counts warranty days by the Indian calendar day', () => {
    expect(daysUntil(new Date('2026-10-21T18:00:00Z'), now)).toBe(0); // 23:30 IST, still today
    expect(daysUntil(new Date('2026-10-21T19:00:00Z'), now)).toBe(1); // 00:30 IST tomorrow
    expect(daysUntil(new Date('2026-11-20T00:00:00Z'), now)).toBe(30);
  });

  it('reminds 90, 30, 7 and 1 days before and on the day, not every day', () => {
    const at = (d: number) => ({ id: String(d), warrantyExpiry: new Date(now.getTime() + d * 86_400_000) });
    const due = warrantyDue([at(91), at(90), at(45), at(30), at(8), at(7), at(1), at(0), at(-1), { id: 'x', warrantyExpiry: null }], now);
    expect(due.map((a) => a.daysLeft)).toEqual([0, 1, 7, 30, 90]);
  });

  it('writes changes the way people read them', () => {
    expect(describeChange({ component: 'Memory', action: 'removed', item: 'DIMM A2', before: '16 GB DDR3 S/N 1', after: null })).toBe('➖ Memory DIMM A2 removed (was 16 GB DDR3 S/N 1)');
    expect(describeChange({ component: 'Firmware', action: 'changed', item: 'BIOS', before: '2.5', after: '2.7' })).toBe('⬆️ Firmware BIOS: 2.5 → 2.7');
  });

  it('sends one warning per organization and logs the change', async () => {
    const sent: Array<{ orgId: string; title: string; severity: string; message: string }> = [];
    const events: unknown[] = [];
    const prisma = { eventLog: { create: async (q: unknown) => events.push(q) } };
    const notifications = { notifyOrganization: async (orgId: string, a: { title: string; severity: string; message: string }) => (sent.push({ orgId, ...a }), 1) };
    const svc = new HardwareAlertsService(prisma as never, notifications as never);
    await svc.hardwareChanged('o1', 'a1', 'Dell', [
      { component: 'Memory', action: 'removed', item: 'DIMM A2', before: '16 GB', after: null },
      { component: 'Drive', action: 'added', item: 'Disk 1', before: null, after: '600 GB' },
    ]);
    expect(sent).toEqual([expect.objectContaining({ orgId: 'o1', title: 'Hardware changed on Dell', severity: 'WARNING' })]);
    expect(sent[0].message).toContain('DIMM A2 removed');
    expect(events).toHaveLength(1);
  });

  it('records but does not announce hardware changed during maintenance', async () => {
    const notifyOrganization = jest.fn();
    const events: unknown[] = [];
    const prisma = { eventLog: { create: async (q: unknown) => events.push(q) }, asset: { findUnique: async () => ({ id: 'a1', datacenter: 'WDC-80' }) } };
    const maintenance = { windowFor: async () => ({ id: 'mw1', title: 'Disk swap' }) };
    const svc = new HardwareAlertsService(prisma as never, { notifyOrganization } as never, maintenance as never);
    await svc.hardwareChanged('o1', 'a1', 'Dell', [{ component: 'Drive', action: 'replaced', item: 'Disk 1', before: 'S/N 1', after: 'S/N 2' }]);
    expect(events).toHaveLength(1);
    expect(notifyOrganization).not.toHaveBeenCalled();
  });

  it('announces a disk that started failing, once', async () => {
    const notifyOrganization = jest.fn(async () => 1);
    const events: unknown[] = [];
    const prisma = { eventLog: { create: async (q: unknown) => events.push(q) } };
    const svc = new HardwareAlertsService(prisma as never, { notifyOrganization } as never);
    const healthy = { drives: [{ id: 'Disk.1', name: 'Disk 1', serialNumber: 'WX1', capacityGB: 4000, mediaType: 'HDD', health: 'OK', state: 'Enabled' }] } as never;
    const failing = { drives: [{ id: 'Disk.1', name: 'Disk 1', serialNumber: 'WX1', capacityGB: 4000, mediaType: 'HDD', health: 'OK', state: 'Enabled', failurePredicted: true }] } as never;
    await svc.diskRisks('o1', 'a1', 'gpu-07', healthy, failing);
    await svc.diskRisks('o1', 'a1', 'gpu-07', failing, failing);
    expect(notifyOrganization).toHaveBeenCalledTimes(1);
    expect(notifyOrganization).toHaveBeenCalledWith('o1', expect.objectContaining({ title: 'Disk failing on gpu-07', severity: 'CRITICAL', assetId: 'a1' }));
    expect(events).toHaveLength(1);
  });
});
