import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bull';

import { DiscoveryService } from './discovery.service';
import { PrismaService } from '../../prisma/prisma.service';
import { SitesService } from '../sites/sites.service';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const prismaMock = {
  discoveryJob: {
    create: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    update: jest.fn(),
    count: jest.fn(),
  },
  discoveryResult: {
    findMany: jest.fn(),
    count: jest.fn(),
  },
};

const bullJob = {
  id: 'bull-job-1',
  discard: jest.fn().mockResolvedValue(undefined),
  remove: jest.fn().mockResolvedValue(undefined),
};

const queueMock = {
  add: jest.fn().mockResolvedValue(bullJob),
  getJob: jest.fn().mockResolvedValue(bullJob),
};

function pagination(overrides = {}) {
  return {
    page: 1,
    limit: 10,
    skip: 0,
    sortBy: 'createdAt',
    sortOrder: 'desc' as const,
    ...overrides,
  };
}

const sampleJob = {
  id: 'job-1',
  organizationId: 'org-1',
  name: 'Lab scan',
  cidrRange: '192.168.1.0/24',
  protocols: ['IPMI', 'REDFISH'],
  options: { timeout: 5000, ports: [623, 443] },
  status: 'PENDING',
  createdById: 'user-1',
  lastRunAt: null,
  _count: { results: 0 },
  createdAt: new Date(),
};

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('DiscoveryService', () => {
  let service: DiscoveryService;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DiscoveryService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: getQueueToken('discovery'), useValue: queueMock },
        { provide: SitesService, useValue: { matchByIp: jest.fn().mockResolvedValue(null) } },
      ],
    }).compile();

    service = module.get<DiscoveryService>(DiscoveryService);
  });

  // -------------------------------------------------------------------------
  // createJob()
  // -------------------------------------------------------------------------

  describe('createJob()', () => {
    it('creates a DiscoveryJob in the DB with PENDING status', async () => {
      prismaMock.discoveryJob.create.mockResolvedValue(sampleJob);

      const result = await service.createJob(
        'org-1',
        { name: 'Lab scan', cidrRange: '192.168.1.0/24' },
        'user-1',
      );

      expect(result.status).toBe('PENDING');
      expect(prismaMock.discoveryJob.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            name: 'Lab scan',
            cidrRange: '192.168.1.0/24',
            status: 'PENDING',
            organizationId: 'org-1',
            createdById: 'user-1',
          }),
        }),
      );
    });

    it('uses defaults for protocols, timeout, and ports when not provided', async () => {
      prismaMock.discoveryJob.create.mockResolvedValue(sampleJob);

      await service.createJob('org-1', { name: 'Quick scan', cidrRange: '10.0.0.0/8' }, 'user-1');

      expect(prismaMock.discoveryJob.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            protocols: ['IPMI', 'REDFISH', 'SSH'],
            options: { timeout: 5000, ports: [623, 443, 22, 80] },
          }),
        }),
      );
    });

    it('returns the created job record', async () => {
      prismaMock.discoveryJob.create.mockResolvedValue(sampleJob);

      const result = await service.createJob('org-1', { name: 'scan', cidrRange: '1.2.3.0/24' }, 'user-1');

      expect(result.id).toBe('job-1');
    });
  });

  // -------------------------------------------------------------------------
  // runJob()
  // -------------------------------------------------------------------------

  describe('runJob()', () => {
    it('enqueues a Bull job and updates queueJobId in DB', async () => {
      prismaMock.discoveryJob.findFirst.mockResolvedValue({ ...sampleJob, status: 'PENDING' });
      prismaMock.discoveryJob.update.mockResolvedValue({ ...sampleJob, status: 'RUNNING' });

      const result = await service.runJob('job-1', 'org-1');

      expect(queueMock.add).toHaveBeenCalledWith(
        'scan',
        expect.objectContaining({ jobId: 'job-1', orgId: 'org-1' }),
        expect.any(Object),
      );
      expect(result).toHaveProperty('queueJobId');
    });

    it('returns an "already running" message without re-queueing', async () => {
      prismaMock.discoveryJob.findFirst.mockResolvedValue({ ...sampleJob, status: 'RUNNING' });

      const result = await service.runJob('job-1', 'org-1');

      expect(result.message).toBe('Job is already running');
      expect(queueMock.add).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // getJobs()
  // -------------------------------------------------------------------------

  describe('getJobs()', () => {
    it('returns paginated discovery jobs for the org', async () => {
      prismaMock.discoveryJob.findMany.mockResolvedValue([sampleJob]);
      prismaMock.discoveryJob.count.mockResolvedValue(1);

      const result = await service.getJobs('org-1', pagination());

      expect(result.items).toHaveLength(1);
      expect(result.total).toBe(1);
      expect(prismaMock.discoveryJob.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { organizationId: 'org-1' } }),
      );
    });

    it('returns empty list when org has no jobs', async () => {
      prismaMock.discoveryJob.findMany.mockResolvedValue([]);
      prismaMock.discoveryJob.count.mockResolvedValue(0);

      const result = await service.getJobs('org-1', pagination());

      expect(result.items).toHaveLength(0);
      expect(result.total).toBe(0);
    });
  });

  // -------------------------------------------------------------------------
  // cancelJob()
  // -------------------------------------------------------------------------

  describe('cancelJob()', () => {
    it('updates job status to CANCELLED when job is RUNNING', async () => {
      const runningJob = { ...sampleJob, status: 'RUNNING', options: { queueJobId: 'bull-job-1' } };
      prismaMock.discoveryJob.findFirst.mockResolvedValue(runningJob);
      prismaMock.discoveryJob.update.mockResolvedValue({ ...runningJob, status: 'CANCELLED' });

      const result = await service.cancelJob('job-1', 'org-1');

      expect(prismaMock.discoveryJob.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'CANCELLED' }),
        }),
      );
      expect(result.message).toBe('Discovery job cancelled');
    });

    it('cancels a PENDING job as well', async () => {
      prismaMock.discoveryJob.findFirst.mockResolvedValue({ ...sampleJob, status: 'PENDING', options: {} });
      prismaMock.discoveryJob.update.mockResolvedValue({ ...sampleJob, status: 'CANCELLED' });

      const result = await service.cancelJob('job-1', 'org-1');

      expect(result.message).toBe('Discovery job cancelled');
    });

    it('returns an info message when job is already COMPLETED without updating DB', async () => {
      prismaMock.discoveryJob.findFirst.mockResolvedValue({ ...sampleJob, status: 'COMPLETED' });

      const result = await service.cancelJob('job-1', 'org-1');

      expect(result.message).toBe('Job is not running');
      expect(prismaMock.discoveryJob.update).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when the job does not exist', async () => {
      prismaMock.discoveryJob.findFirst.mockResolvedValue(null);

      await expect(service.cancelJob('missing', 'org-1')).rejects.toThrow(NotFoundException);
    });
  });

  // -------------------------------------------------------------------------
  // getResults()
  // -------------------------------------------------------------------------

  describe('getResults()', () => {
    it('returns paginated results for a job', async () => {
      prismaMock.discoveryJob.findFirst.mockResolvedValue(sampleJob);
      const results = [
        { id: 'r1', jobId: 'job-1', ipAddress: '192.168.1.1', createdAt: new Date() },
      ];
      prismaMock.discoveryResult.findMany.mockResolvedValue(results);
      prismaMock.discoveryResult.count.mockResolvedValue(1);

      const result = await service.getResults('job-1', 'org-1', pagination());

      expect(result.items).toHaveLength(1);
      expect(result.total).toBe(1);
    });

    it('throws NotFoundException when the job does not belong to the org', async () => {
      prismaMock.discoveryJob.findFirst.mockResolvedValue(null);

      await expect(service.getResults('bad-job', 'org-1', pagination())).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
