import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { AssetStatus, AssetType } from '@prisma/client';

import { AssetsService } from './assets.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SitesService } from '../sites/sites.service';

// ---------------------------------------------------------------------------
// paginate is used internally – we let it run naturally by feeding the right
// data shape from our mocks.
// ---------------------------------------------------------------------------

const prismaMock = {
  asset: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    count: jest.fn(),
    groupBy: jest.fn(),
  },
  alertEvent: {
    count: jest.fn(),
  },
};

const auditServiceMock = {
  log: jest.fn().mockResolvedValue(undefined),
};

const sitesServiceMock = {
  resolveForAsset: jest.fn().mockResolvedValue(null),
  findOne: jest.fn().mockImplementation((_org: string, id: string) => Promise.resolve({ id })),
};

// ---------------------------------------------------------------------------
// Helper pagination DTO
// ---------------------------------------------------------------------------

function pagination(overrides = {}) {
  return {
    page: 1,
    limit: 10,
    skip: 0,
    sortBy: 'createdAt',
    sortOrder: 'desc' as const,
    search: undefined,
    ...overrides,
  };
}

const sampleAsset = {
  id: 'asset-1',
  organizationId: 'org-1',
  hostname: 'bmc-01.lab',
  ipAddress: '192.168.1.10',
  assetType: AssetType.IPMI_BMC,
  status: AssetStatus.ONLINE,
  vendor: 'Supermicro',
  model: 'X11DPH-T',
  serialNumber: 'SN001',
  datacenter: 'DC1',
  createdAt: new Date('2024-01-01'),
  _count: { metrics: 5, eventLogs: 2, alertEvents: 0 },
};

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('AssetsService', () => {
  let service: AssetsService;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AssetsService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: AuditService, useValue: auditServiceMock },
        { provide: SitesService, useValue: sitesServiceMock },
      ],
    }).compile();

    service = module.get<AssetsService>(AssetsService);
  });

  // -------------------------------------------------------------------------
  // findAll()
  // -------------------------------------------------------------------------

  describe('findAll()', () => {
    it('returns paginated results for an org', async () => {
      prismaMock.asset.findMany.mockResolvedValue([sampleAsset]);
      prismaMock.asset.count.mockResolvedValue(1);

      const result = await service.findAll('org-1', pagination());

      expect(result.items).toHaveLength(1);
      expect(result.total).toBe(1);
      expect(prismaMock.asset.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ organizationId: 'org-1' }) }),
      );
    });

    it('returns empty list when no assets exist', async () => {
      prismaMock.asset.findMany.mockResolvedValue([]);
      prismaMock.asset.count.mockResolvedValue(0);

      const result = await service.findAll('org-1', pagination());

      expect(result.items).toHaveLength(0);
      expect(result.total).toBe(0);
    });

    it('applies search filter via OR clause', async () => {
      prismaMock.asset.findMany.mockResolvedValue([sampleAsset]);
      prismaMock.asset.count.mockResolvedValue(1);

      await service.findAll('org-1', pagination({ search: 'bmc-01' }));

      expect(prismaMock.asset.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: expect.arrayContaining([
              expect.objectContaining({ hostname: expect.objectContaining({ contains: 'bmc-01' }) }),
            ]),
          }),
        }),
      );
    });

    it('applies assetType filter when provided', async () => {
      prismaMock.asset.findMany.mockResolvedValue([]);
      prismaMock.asset.count.mockResolvedValue(0);

      await service.findAll('org-1', pagination(), { type: AssetType.BMC });

      expect(prismaMock.asset.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ assetType: AssetType.BMC }),
        }),
      );
    });
  });

  // -------------------------------------------------------------------------
  // findOne()
  // -------------------------------------------------------------------------

  describe('findOne()', () => {
    it('returns the asset with all relations included', async () => {
      prismaMock.asset.findFirst.mockResolvedValue(sampleAsset);

      const result = await service.findOne('asset-1', 'org-1');

      expect(result.id).toBe('asset-1');
      expect(prismaMock.asset.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'asset-1', organizationId: 'org-1' } }),
      );
    });

    it('throws NotFoundException when asset does not exist', async () => {
      prismaMock.asset.findFirst.mockResolvedValue(null);

      await expect(service.findOne('missing', 'org-1')).rejects.toThrow(NotFoundException);
    });
  });

  // -------------------------------------------------------------------------
  // create()
  // -------------------------------------------------------------------------

  describe('create()', () => {
    it('creates the asset and returns it', async () => {
      prismaMock.asset.create.mockResolvedValue(sampleAsset);

      const dto = {
        hostname: 'bmc-01.lab',
        ipAddress: '192.168.1.10',
        assetType: AssetType.IPMI_BMC,
      };

      const result = await service.create('org-1', dto as any, 'user-1');

      expect(result.id).toBe('asset-1');
      expect(prismaMock.asset.create).toHaveBeenCalledTimes(1);
    });

    it('writes an audit CREATE event', async () => {
      prismaMock.asset.create.mockResolvedValue(sampleAsset);

      await service.create('org-1', { hostname: 'x', ipAddress: '1.2.3.4', assetType: AssetType.IPMI_BMC } as any, 'user-1');

      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'CREATE', resource: 'asset', userId: 'user-1' }),
      );
    });
  });

  // -------------------------------------------------------------------------
  // update()
  // -------------------------------------------------------------------------

  describe('update()', () => {
    it('returns the updated asset', async () => {
      const updated = { ...sampleAsset, hostname: 'bmc-01-updated.lab' };
      prismaMock.asset.findFirst.mockResolvedValue(sampleAsset);
      prismaMock.asset.update.mockResolvedValue(updated);

      const result = await service.update('asset-1', 'org-1', { hostname: 'bmc-01-updated.lab' } as any, 'user-1');

      expect(result.hostname).toBe('bmc-01-updated.lab');
    });

    it('writes an audit UPDATE event', async () => {
      prismaMock.asset.findFirst.mockResolvedValue(sampleAsset);
      prismaMock.asset.update.mockResolvedValue(sampleAsset);

      await service.update('asset-1', 'org-1', {} as any, 'user-1');

      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'UPDATE', resource: 'asset' }),
      );
    });

    it('throws NotFoundException when the asset does not exist', async () => {
      prismaMock.asset.findFirst.mockResolvedValue(null);

      await expect(
        service.update('missing', 'org-1', {} as any, 'user-1'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // -------------------------------------------------------------------------
  // remove()
  // -------------------------------------------------------------------------

  describe('remove()', () => {
    it('deletes the asset and returns a success message', async () => {
      prismaMock.asset.findFirst.mockResolvedValue(sampleAsset);
      prismaMock.asset.delete.mockResolvedValue(sampleAsset);

      const result = await service.remove('asset-1', 'org-1', 'user-1');

      expect(result.message).toBe('Asset deleted successfully');
      expect(prismaMock.asset.delete).toHaveBeenCalledWith({ where: { id: 'asset-1' } });
    });

    it('writes an audit DELETE event', async () => {
      prismaMock.asset.findFirst.mockResolvedValue(sampleAsset);
      prismaMock.asset.delete.mockResolvedValue({});

      await service.remove('asset-1', 'org-1', 'user-1');

      expect(auditServiceMock.log).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'DELETE', resource: 'asset' }),
      );
    });
  });

  // -------------------------------------------------------------------------
  // updateStatus()
  // -------------------------------------------------------------------------

  describe('updateStatus()', () => {
    it('updates the asset status', async () => {
      const updated = { ...sampleAsset, status: AssetStatus.OFFLINE };
      prismaMock.asset.update.mockResolvedValue(updated);

      const result = await service.updateStatus('asset-1', 'org-1', AssetStatus.OFFLINE);

      expect(result.status).toBe(AssetStatus.OFFLINE);
      expect(prismaMock.asset.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: AssetStatus.OFFLINE }) }),
      );
    });

    it('sets lastSeenAt when transitioning to ONLINE', async () => {
      prismaMock.asset.update.mockResolvedValue({ ...sampleAsset, status: AssetStatus.ONLINE });

      await service.updateStatus('asset-1', 'org-1', AssetStatus.ONLINE);

      expect(prismaMock.asset.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: AssetStatus.ONLINE,
            lastSeenAt: expect.any(Date),
          }),
        }),
      );
    });
  });

  // -------------------------------------------------------------------------
  // getStats()
  // -------------------------------------------------------------------------

  describe('getStats()', () => {
    it('returns total count and maps byStatus and byType', async () => {
      prismaMock.asset.count.mockResolvedValue(5);
      prismaMock.asset.groupBy
        .mockResolvedValueOnce([
          { status: 'ONLINE', _count: { status: 3 } },
          { status: 'OFFLINE', _count: { status: 2 } },
        ])
        .mockResolvedValueOnce([{ assetType: 'IPMI_BMC', _count: { assetType: 4 } }]);
      prismaMock.alertEvent.count.mockResolvedValue(2);

      const result = await service.getStats('org-1');

      expect(result.total).toBe(5);
      expect(result.activeAlerts).toBe(2);
      expect(result.byStatus).toEqual({ ONLINE: 3, OFFLINE: 2 });
      expect(result.byType).toEqual({ IPMI_BMC: 4 });
    });
  });
});
