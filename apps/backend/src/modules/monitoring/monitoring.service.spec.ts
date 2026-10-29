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
    it('returns aggregate stats including total, online, offline and activeAlerts', async () => {
      prismaMock.asset.findMany.mockResolvedValue([
        { id: 'a1', hostname: 'h1', status: 'ONLINE' },
        { id: 'a2', hostname: 'h2', status: 'OFFLINE' },
      ]);
      prismaMock.metricReading.findMany
        .mockResolvedValueOnce([{ assetId: 'a1', value: 50 }])  // CPU
        .mockResolvedValueOnce([{ assetId: 'a1', value: 75 }]); // MEMORY
      prismaMock.alertEvent.count.mockResolvedValue(2);

      const result = await service.getDashboardMetrics('org-1');

      expect(result.totalAssets).toBe(2);
      expect(result.onlineAssets).toBe(1);
      expect(result.offlineAssets).toBe(1);
      expect(result.activeAlerts).toBe(2);
      expect(result.avgCpuPercent).toBe(50);
      expect(result.avgMemoryPercent).toBe(75);
    });

    it('returns null averages when no metrics exist', async () => {
      prismaMock.asset.findMany.mockResolvedValue([{ id: 'a1', hostname: 'h1', status: 'ONLINE' }]);
      prismaMock.metricReading.findMany.mockResolvedValue([]);
      prismaMock.alertEvent.count.mockResolvedValue(0);

      const result = await service.getDashboardMetrics('org-1');

      expect(result.avgCpuPercent).toBeNull();
      expect(result.avgMemoryPercent).toBeNull();
    });
  });
});
