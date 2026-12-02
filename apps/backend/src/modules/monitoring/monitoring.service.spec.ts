import { AccessService } from '../../common/access/access.service';
import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';

import { MonitoringService, MetricType } from './monitoring.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AssetsService } from '../assets/assets.service';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const prismaMock = {
  asset: {
    findMany: jest.fn(),
  },
  metricReading: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    create: jest.fn(),
    count: jest.fn(),
  },
  alertEvent: {
    count: jest.fn(),
  },
};

const queueMock = {
  add: jest.fn().mockResolvedValue({ id: 'q-job-1' }),
};

const sampleAsset = {
  id: 'asset-1',
  hostname: 'bmc-01.lab',
  ipAddress: '192.168.1.10',
  status: 'ONLINE',
  organizationId: 'org-1',
};

const assetsServiceMock = {
  findOne: jest.fn().mockResolvedValue(sampleAsset),
};

function pagination(overrides = {}) {
  return {
    page: 1,
    limit: 10,
    skip: 0,
    sortBy: 'timestamp',
    sortOrder: 'desc' as const,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('MonitoringService', () => {
  let service: MonitoringService;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MonitoringService,
        { provide: PrismaService, useValue: prismaMock },
        // Unrestricted access, as for an owner or a background job
        { provide: AccessService, useValue: { assetWhere: async () => ({}), assertVisible: async () => undefined, assertUnrestricted: async () => undefined } },
        { provide: AssetsService, useValue: assetsServiceMock },
        { provide: getQueueToken('monitoring'), useValue: queueMock },
      ],
    }).compile();

    service = module.get<MonitoringService>(MonitoringService);
  });

  // -------------------------------------------------------------------------
  // collectMetrics()
  // -------------------------------------------------------------------------

  describe('collectMetrics()', () => {
    it('enqueues a "collect" job and returns queued:true with jobId', async () => {
      const result = await service.collectMetrics('asset-1');

      expect(result.queued).toBe(true);
      expect(result.jobId).toBe('q-job-1');
      expect(queueMock.add).toHaveBeenCalledWith(
        'collect',
        { assetId: 'asset-1' },
        expect.any(Object),
      );
    });
  });

  // -------------------------------------------------------------------------
  // getMetrics()
  // -------------------------------------------------------------------------

  describe('getMetrics()', () => {
    it('returns paginated metrics for an asset in a time range', async () => {
      const now = new Date();
      const from = new Date(now.getTime() - 3600_000);
      const metrics = [
        { id: 'm1', assetId: 'asset-1', type: 'CPU', value: 42, unit: '%', timestamp: now },
      ];

      prismaMock.metricReading.findMany.mockResolvedValue(metrics);
      prismaMock.metricReading.count.mockResolvedValue(1);

      const result = await service.getMetrics('asset-1', 'org-1', 'CPU', from, now, pagination());

      expect(result.items).toHaveLength(1);
      expect(result.total).toBe(1);
      expect(assetsServiceMock.findOne).toHaveBeenCalledWith('asset-1', 'org-1');
    });

    it('applies the type filter when provided', async () => {
      const now = new Date();
      prismaMock.metricReading.findMany.mockResolvedValue([]);
      prismaMock.metricReading.count.mockResolvedValue(0);

      await service.getMetrics('asset-1', 'org-1', 'MEMORY', new Date(0), now, pagination());

      expect(prismaMock.metricReading.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ metricType: 'MEMORY_USAGE' }) }),
      );
    });

    it('does not add a type key to the where clause when type is undefined', async () => {
      const now = new Date();
      prismaMock.metricReading.findMany.mockResolvedValue([]);
      prismaMock.metricReading.count.mockResolvedValue(0);

      await service.getMetrics('asset-1', 'org-1', undefined, new Date(0), now, pagination());

      const whereArg = prismaMock.metricReading.findMany.mock.calls[0][0].where;
      expect(whereArg).not.toHaveProperty('metricType');
    });

    it('delegates org-ownership check to AssetsService.findOne', async () => {
      prismaMock.metricReading.findMany.mockResolvedValue([]);
      prismaMock.metricReading.count.mockResolvedValue(0);

      await service.getMetrics('asset-1', 'org-1', undefined, new Date(0), new Date(), pagination());

      expect(assetsServiceMock.findOne).toHaveBeenCalledWith('asset-1', 'org-1');
    });

    it('propagates NotFoundException when asset does not belong to org', async () => {
      assetsServiceMock.findOne.mockRejectedValueOnce(new NotFoundException('Asset not found'));

      await expect(
        service.getMetrics('bad-asset', 'org-1', undefined, new Date(0), new Date(), pagination()),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // -------------------------------------------------------------------------
  // getLatestMetrics()
  // -------------------------------------------------------------------------

  describe('getLatestMetrics()', () => {
    it('returns one reading per metric type keyed by lower-case type name', async () => {
      const types: MetricType[] = ['CPU', 'MEMORY', 'DISK', 'NETWORK', 'TEMPERATURE', 'POWER', 'FAN'];

      types.forEach((type, i) => {
        prismaMock.metricReading.findFirst.mockResolvedValueOnce({
          id: `m${i}`,
          assetId: 'asset-1',
          type,
          value: i * 10,
          unit: '%',
          timestamp: new Date(),
        });
      });

      const result = await service.getLatestMetrics('asset-1', 'org-1');

      expect(result).toHaveProperty('cpu');
      expect(result).toHaveProperty('memory');
      expect(result).toHaveProperty('disk');
      expect(result).toHaveProperty('fan');
      expect((result as Record<string, unknown>).cpu).toMatchObject({ type: 'CPU' });
    });

    it('returns null entries for metric types with no readings', async () => {
      prismaMock.metricReading.findFirst.mockResolvedValue(null);

      const result = await service.getLatestMetrics('asset-1', 'org-1');

      Object.values(result as Record<string, unknown>).forEach((v) => expect(v).toBeNull());
    });

    it('verifies asset ownership before querying metrics', async () => {
      prismaMock.metricReading.findFirst.mockResolvedValue(null);

      await service.getLatestMetrics('asset-1', 'org-1');

      expect(assetsServiceMock.findOne).toHaveBeenCalledWith('asset-1', 'org-1');
    });
  });

  // -------------------------------------------------------------------------
  // saveMetric()
  // -------------------------------------------------------------------------

  describe('saveMetric()', () => {
    it('saves a metric reading and returns the created record', async () => {
      const created = { id: 'm-new', assetId: 'asset-1', type: 'CPU', value: 55, unit: '%', timestamp: new Date() };
      prismaMock.metricReading.create.mockResolvedValue(created);

      const result = await service.saveMetric('asset-1', 'CPU', 55, '%');

      expect(result.id).toBe('m-new');
      expect(result.value).toBe(55);
      expect(prismaMock.metricReading.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ assetId: 'asset-1', metricType: 'CPU_USAGE', value: 55, unit: '%' }),
        }),
      );
    });

    it('stores optional metadata when provided', async () => {
      prismaMock.metricReading.create.mockResolvedValue({ id: 'm2' });

      await service.saveMetric('asset-1', 'TEMPERATURE', 72, 'C', { sensor: 'CPU0' });

      expect(prismaMock.metricReading.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ labels: { sensor: 'CPU0' } }),
        }),
      );
    });

    it('defaults metadata to empty object when not provided', async () => {
      prismaMock.metricReading.create.mockResolvedValue({ id: 'm3' });

      await service.saveMetric('asset-1', 'FAN', 3200, 'rpm');

      expect(prismaMock.metricReading.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ labels: {} }),
        }),
      );
    });

    it('sets timestamp to the current time', async () => {
      const before = Date.now();
      prismaMock.metricReading.create.mockResolvedValue({ id: 'm4' });

      await service.saveMetric('asset-1', 'POWER', 250, 'W');

      const callData = prismaMock.metricReading.create.mock.calls[0][0].data;
      expect(callData.timestamp).toBeInstanceOf(Date);
      expect(callData.timestamp.getTime()).toBeGreaterThanOrEqual(before);
    });
  });

  // -------------------------------------------------------------------------
  // getDashboardMetrics()
  // -------------------------------------------------------------------------

  describe('getDashboardMetrics()', () => {
    const t = new Date('2026-12-03T10:00:00Z');
    const reading = (assetId: string, metricType: string, name: string, value: number, status: string | null = null) => ({ assetId, metricType, name, value, status, timestamp: t });

    it('shows the fleet as the BMCs report it: power, inlet, fans, flagged sensors, power state; problems first', async () => {
      prismaMock.asset.findMany.mockResolvedValue([
        { id: 'a1', hostname: 'h1', ipAddress: '10.0.0.1', status: 'ONLINE', ipmiData: null, redfishData: { powerState: 'On' }, vmwareHostData: null },
        { id: 'a2', hostname: 'h2', ipAddress: '10.0.0.2', status: 'ONLINE', ipmiData: { powerState: 'on' }, redfishData: null, vmwareHostData: null },
        { id: 'a3', hostname: null, ipAddress: '10.0.0.3', status: 'OFFLINE', ipmiData: null, redfishData: null, vmwareHostData: null },
      ]);
      prismaMock.metricReading.findMany.mockResolvedValue([
        // h1: Redfish, one PowerControl figure, cool inlet, all fans fine
        reading('a1', 'POWER_USAGE', 'Server Power Control', 412),
        reading('a1', 'INLET_TEMP', 'Inlet Temp', 24),
        reading('a1', 'CPU_TEMP', 'CPU1 Temp', 61),
        reading('a1', 'FAN_SPEED', 'Fan1', 6000, 'OK'),
        reading('a1', 'FAN_SPEED', 'Fan2', 6100, 'OK'),
        // h2: IPMI SDR with both PSU inputs and a total, hot inlet, one stopped fan
        reading('a2', 'POWER_USAGE', 'PS1 Input Power', 210),
        reading('a2', 'POWER_USAGE', 'PS2 Input Power', 205),
        reading('a2', 'POWER_USAGE', 'Total Power', 415),
        reading('a2', 'INLET_TEMP', 'Inlet Temp', 41),
        reading('a2', 'FAN_SPEED', 'FAN1', 0, 'ok'),
        reading('a2', 'FAN_SPEED', 'FAN2', 5400, 'ok'),
      ]);
      prismaMock.alertEvent.count.mockResolvedValue(2);

      const result = await service.getDashboardMetrics('org-1');

      expect(result).toMatchObject({
        totalAssets: 3,
        onlineAssets: 2,
        offlineAssets: 1,
        activeAlerts: 2,
        power: { totalWatts: 827, servers: 2 },
        hottestInlet: { assetId: 'a2', hostname: 'h2', tempC: 41 },
        avgInletTempC: 32.5,
        sensorProblems: { critical: 1, warning: 0 },
        notReporting: 1,
        avgCpuPercent: null,
        avgMemoryPercent: null,
      });
      // the critical server first, then the offline one, then the rest
      expect(result.assets.map((a) => a.id)).toEqual(['a2', 'a3', 'a1']);
      expect(result.assets[0]).toMatchObject({ powerState: 'ON', powerWatts: 415, inletTempC: 41, fans: { total: 2, stopped: 1 }, problem: 'critical' });
      expect(result.assets[2]).toMatchObject({ powerState: 'ON', powerWatts: 412, inletTempC: 24, cpuTempC: 61, fans: { total: 2, stopped: 0 }, problem: null, cpu: null, memory: null });
      expect(result.assets[1]).toMatchObject({ powerState: null, powerWatts: null, inletTempC: null, fans: null, problem: null, lastReadingAt: null });
      // readings of the last 15 minutes, not 5: the collector runs every 5 and a slow BMC misses one
      const since: Date = prismaMock.metricReading.findMany.mock.calls[0][0].where.timestamp.gte;
      expect(Date.now() - since.getTime()).toBeGreaterThan(14 * 60_000);
    });

    it('still averages CPU / memory use where an API gives it (Proxmox, vSphere)', async () => {
      prismaMock.asset.findMany.mockResolvedValue([
        { id: 'a1', hostname: 'pve1', ipAddress: '10.0.0.1', status: 'ONLINE', ipmiData: null, redfishData: null, vmwareHostData: null },
        { id: 'a2', hostname: 'pve2', ipAddress: '10.0.0.2', status: 'ONLINE', ipmiData: null, redfishData: null, vmwareHostData: { powerState: 'poweredOn' } },
      ]);
      prismaMock.metricReading.findMany.mockResolvedValue([
        reading('a1', 'CPU_USAGE', 'Node CPU', 50),
        reading('a1', 'MEMORY_USAGE', 'Node memory', 75),
        reading('a2', 'CPU_USAGE', 'Node CPU', 30),
      ]);
      prismaMock.alertEvent.count.mockResolvedValue(0);

      const result = await service.getDashboardMetrics('org-1');

      expect(result.avgCpuPercent).toBe(40);
      expect(result.avgMemoryPercent).toBe(75);
      expect(result.assets.find((a) => a.id === 'a2')).toMatchObject({ powerState: 'ON', cpu: 30, memory: null });
      expect(result.power).toEqual({ totalWatts: 0, servers: 0 });
      expect(result.hottestInlet).toBeNull();
    });
  });
});
