import { AlertEngineService } from './alert-engine.service';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

function makePrisma() {
  return {
    asset: { findUnique: jest.fn(), findMany: jest.fn() },
    alertRule: { findMany: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    alertEvent: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'evt-1', ...data })),
      update: jest.fn().mockResolvedValue({}),
    },
    alertChannel: {
      findMany: jest.fn().mockResolvedValue([{ id: 'ch-1', type: 'SLACK', name: 'Ops', config: { webhookUrl: 'https://hooks.example/x' } }]),
    },
    metricReading: { findFirst: jest.fn(), findMany: jest.fn() },
    eventLog: { create: jest.fn() },
  };
}

const baseRule = {
  id: 'rule-1',
  organizationId: 'org-1',
  name: 'Rule',
  metricType: null,
  threshold: null,
  thresholdUpper: null,
  severity: 'CRITICAL',
  isActive: true,
  channelIds: ['ch-1'],
  assetFilters: {},
  cooldownMinutes: 15,
  evaluationWindow: 10,
  notifyOnResolve: true,
};

const asset = (status: string) => ({
  id: 'asset-1',
  organizationId: 'org-1',
  hostname: 'r750-01',
  ipAddress: '10.0.0.21',
  status,
  isManaged: true,
});

function setup(maintenanceWindow: unknown = null) {
  const prisma = makePrisma();
  const maintenance = { windowFor: jest.fn().mockResolvedValue(maintenanceWindow) };
  const notifications = { sendAlert: jest.fn().mockResolvedValue(undefined), push: jest.fn().mockResolvedValue(undefined) };
  const events = { emitToOrg: jest.fn() };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const engine = new AlertEngineService(prisma as any, notifications as any, events as any, maintenance as any);
  return { prisma, notifications, events, engine };
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('AlertEngineService', () => {
  describe('maintenance windows', () => {
    const offlineRule = { ...baseRule, name: 'Server Offline', condition: 'OFFLINE' };

    it('raises nothing and sends nothing while the server is in maintenance', async () => {
      const { prisma, notifications, engine } = setup({ id: 'mw-1', title: 'RAM upgrade' });
      prisma.asset.findUnique.mockResolvedValue(asset('OFFLINE'));
      prisma.alertRule.findMany.mockResolvedValue([offlineRule]);

      const summary = await engine.evaluateAsset('asset-1');

      expect(summary.raised).toBe(0);
      expect(prisma.alertEvent.create).not.toHaveBeenCalled();
      expect(notifications.sendAlert).not.toHaveBeenCalled();
      expect(notifications.push).not.toHaveBeenCalled();
    });

    it('still closes an alert that cleared during maintenance, without a notice', async () => {
      const { prisma, notifications, engine } = setup({ id: 'mw-1', title: 'RAM upgrade' });
      prisma.asset.findUnique.mockResolvedValue(asset('ONLINE'));
      prisma.alertRule.findMany.mockResolvedValue([offlineRule]);
      prisma.alertEvent.findFirst.mockResolvedValue({ id: 'evt-open', status: 'OPEN', createdAt: new Date() });

      const summary = await engine.evaluateAsset('asset-1');

      expect(summary.resolved).toBe(1);
      expect(notifications.sendAlert).not.toHaveBeenCalled();
    });
  });

  describe('server offline rule', () => {
    const offlineRule = { ...baseRule, name: 'Server Offline', condition: 'OFFLINE' };

    it('raises an alert and notifies the rule channels when the server is offline', async () => {
      const { prisma, notifications, engine } = setup();
      prisma.asset.findUnique.mockResolvedValue(asset('OFFLINE'));
      prisma.alertRule.findMany.mockResolvedValue([offlineRule]);

      const summary = await engine.evaluateAsset('asset-1');

      expect(summary.raised).toBe(1);
      expect(prisma.alertEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ ruleId: 'rule-1', message: 'r750-01 is offline' }) }),
      );
      expect(notifications.sendAlert).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'SLACK' }),
        expect.objectContaining({ title: 'Server Offline', severity: 'CRITICAL', assetHostname: 'r750-01' }),
      );
    });

    it('does not raise a second alert while one is already open', async () => {
      const { prisma, notifications, engine } = setup();
      prisma.asset.findUnique.mockResolvedValue(asset('OFFLINE'));
      prisma.alertRule.findMany.mockResolvedValue([offlineRule]);
      prisma.alertEvent.findFirst.mockResolvedValue({ id: 'evt-open', status: 'OPEN', createdAt: new Date() });

      const summary = await engine.evaluateAsset('asset-1');

      expect(summary.raised).toBe(0);
      expect(notifications.sendAlert).not.toHaveBeenCalled();
    });

    it('resolves the open alert and sends a recovery notice when the server is back', async () => {
      const { prisma, notifications, engine } = setup();
      prisma.asset.findUnique.mockResolvedValue(asset('ONLINE'));
      prisma.alertRule.findMany.mockResolvedValue([offlineRule]);
      prisma.alertEvent.findFirst.mockResolvedValue({ id: 'evt-open', status: 'OPEN', createdAt: new Date() });

      const summary = await engine.evaluateAsset('asset-1');

      expect(summary.resolved).toBe(1);
      expect(prisma.alertEvent.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'evt-open' }, data: expect.objectContaining({ status: 'RESOLVED' }) }),
      );
      expect(notifications.sendAlert).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ title: 'Resolved: Server Offline', severity: 'INFO' }),
      );
    });

    it('waits until the server has been unreachable for the rule window', async () => {
      const { prisma, notifications, engine } = setup();
      prisma.asset.findUnique.mockResolvedValue({ ...asset('OFFLINE'), lastSeenAt: new Date(Date.now() - 10 * 60_000) });
      prisma.alertRule.findMany.mockResolvedValue([{ ...offlineRule, evaluationWindow: 15 }]);

      const summary = await engine.evaluateAsset('asset-1');

      expect(summary.raised).toBe(0);
      expect(prisma.alertEvent.create).not.toHaveBeenCalled();
      expect(notifications.push).not.toHaveBeenCalled();
    });

    it('fires once the server has been unreachable longer than the window and says for how long', async () => {
      const { prisma, engine } = setup();
      prisma.asset.findUnique.mockResolvedValue({ ...asset('OFFLINE'), lastSeenAt: new Date(Date.now() - 16 * 60_000) });
      prisma.alertRule.findMany.mockResolvedValue([{ ...offlineRule, evaluationWindow: 15 }]);

      const summary = await engine.evaluateAsset('asset-1');

      expect(summary.raised).toBe(1);
      expect(prisma.alertEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ message: 'r750-01 is offline (no answer for 16 min)' }) }),
      );
    });

    it('stays quiet during the cooldown after a recent alert', async () => {
      const { prisma, notifications, engine } = setup();
      prisma.asset.findUnique.mockResolvedValue(asset('OFFLINE'));
      prisma.alertRule.findMany.mockResolvedValue([offlineRule]);
      prisma.alertEvent.findFirst
        .mockResolvedValueOnce(null) // no open alert
        .mockResolvedValueOnce({ id: 'evt-old', status: 'RESOLVED', createdAt: new Date(Date.now() - 5 * 60_000) });

      const summary = await engine.evaluateAsset('asset-1');

      expect(summary.raised).toBe(0);
      expect(notifications.sendAlert).not.toHaveBeenCalled();
    });
  });

  describe('metric rules across several sensors', () => {
    const fanRule = { ...baseRule, name: 'Fan Speed Critical', metricType: 'FAN_SPEED', condition: 'LESS_THAN', threshold: 500 };
    const ts = new Date();
    const fans = (values: number[]) =>
      values.map((value, i) => ({ name: `FAN${i + 1}`, value, unit: 'RPM', timestamp: ts }));

    it('fires when any one fan is below the threshold, naming the failed fan', async () => {
      const { prisma, engine } = setup();
      prisma.asset.findUnique.mockResolvedValue(asset('ONLINE'));
      prisma.alertRule.findMany.mockResolvedValue([fanRule]);
      prisma.metricReading.findFirst.mockResolvedValue({ timestamp: ts });
      prisma.metricReading.findMany.mockResolvedValue(fans([7200, 7100, 0, 7300]));

      const summary = await engine.evaluateAsset('asset-1');

      expect(summary.raised).toBe(1);
      expect(prisma.alertEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ value: 0, message: expect.stringContaining('(FAN3) is 0 RPM') }),
        }),
      );
    });

    it('does not fire when every fan is healthy', async () => {
      const { prisma, engine } = setup();
      prisma.asset.findUnique.mockResolvedValue(asset('ONLINE'));
      prisma.alertRule.findMany.mockResolvedValue([fanRule]);
      prisma.metricReading.findFirst.mockResolvedValue({ timestamp: ts });
      prisma.metricReading.findMany.mockResolvedValue(fans([7200, 7100, 6900]));

      const summary = await engine.evaluateAsset('asset-1');

      expect(summary.raised).toBe(0);
      expect(prisma.alertEvent.create).not.toHaveBeenCalled();
    });

    it('a Health (status) alert names the sensor the BMC reports as failed', async () => {
      const { prisma, engine } = setup();
      const healthRule = { ...baseRule, id: 'rule-h', name: 'Health', condition: 'STATUS_CHANGE', severity: 'WARNING' };
      prisma.asset.findUnique.mockResolvedValue(asset('DEGRADED'));
      prisma.alertRule.findMany.mockResolvedValue([healthRule]);
      prisma.metricReading.findFirst.mockResolvedValue({ timestamp: ts });
      prisma.metricReading.findMany.mockResolvedValue([
        { name: 'P_VBAT', metricType: 'BATTERY_VOLTAGE', value: 0, unit: 'V', status: 'Critical', timestamp: ts },
        { name: 'CPU Temp', metricType: 'CPU_TEMP', value: 41, unit: '°C', status: 'OK', timestamp: ts },
      ]);

      const summary = await engine.evaluateAsset('asset-1');

      expect(summary.raised).toBe(1);
      expect(prisma.alertEvent.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ message: 'r750-01 status is DEGRADED: P_VBAT Critical (0 V)' }) }),
      );
    });

    it('a status change is recorded with its reason', async () => {
      const { prisma, engine } = setup();
      await engine.recordStatusChange(asset('DEGRADED') as never, 'ONLINE', 'P_VBAT Critical (0 V)');
      expect(prisma.eventLog.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ message: 'Status changed from ONLINE to DEGRADED: P_VBAT Critical (0 V)', details: { from: 'ONLINE', to: 'DEGRADED', reason: 'P_VBAT Critical (0 V)' } }) }),
      );
    });

    it('skips the rule when there are no recent readings', async () => {
      const { prisma, engine } = setup();
      prisma.asset.findUnique.mockResolvedValue(asset('ONLINE'));
      prisma.alertRule.findMany.mockResolvedValue([fanRule]);
      prisma.metricReading.findFirst.mockResolvedValue(null);

      const summary = await engine.evaluateAsset('asset-1');

      expect(summary.raised).toBe(0);
      expect(prisma.metricReading.findMany).not.toHaveBeenCalled();
    });
  });
});
