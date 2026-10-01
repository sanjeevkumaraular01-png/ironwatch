import { BadRequestException, Injectable, NotFoundException, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import { DiscoveryProtocol } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PaginationDto, paginate } from '../../common/dto/pagination.dto';
import { isPrivateAddress, privateBmcRequiresAgent } from '../../common/utils/network-policy';

export interface CreateDiscoveryJobDto {
  name: string;
  cidrRange: string;
  protocols?: string[];
  timeout?: number;
  ports?: number[];
}

@Injectable()
export class DiscoveryService {
  private readonly logger = new Logger(DiscoveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('discovery') private readonly discoveryQueue: Queue,
  ) {}

  async createJob(orgId: string, dto: CreateDiscoveryJobDto, userId: string) {
    // Scanning a private network from the cloud server would mean a direct route to it
    const base = String(dto.cidrRange ?? '').split('/')[0].trim();
    if (privateBmcRequiresAgent() && isPrivateAddress(base)) {
      throw new BadRequestException(
        `${dto.cidrRange} is a private network. Network discovery runs from this server and private BMC networks are reached only through DC agents; add those servers by IP under Assets and choose their DC agent.`,
      );
    }
    const validProtocols = new Set(Object.values(DiscoveryProtocol));
    const protocols = (dto.protocols ?? ['IPMI', 'REDFISH', 'SSH'])
      .map((p) => p.toUpperCase())
      .filter((p): p is DiscoveryProtocol => validProtocols.has(p as DiscoveryProtocol));

    const job = await this.prisma.discoveryJob.create({
      data: {
        name: dto.name,
        cidrRange: dto.cidrRange,
        protocols,
        status: 'PENDING',
        organizationId: orgId,
        createdById: userId,
        options: { timeout: dto.timeout ?? 5000, ports: dto.ports ?? [623, 443, 22, 80] },
      },
    });

    return job;
  }

  private jobOptions(job: { options: unknown }): { timeout?: number; ports?: number[]; queueJobId?: string } {
    return (job.options ?? {}) as { timeout?: number; ports?: number[]; queueJobId?: string };
  }

  async runJob(id: string, orgId: string) {
    const job = await this.getJob(id, orgId);

    if (job.status === 'RUNNING') {
      return { message: 'Job is already running', job };
    }

    const opts = this.jobOptions(job);

    await this.prisma.discoveryJob.update({
      where: { id },
      data: { status: 'RUNNING', lastRunAt: new Date(), errorMessage: null },
    });

    const bullJob = await this.discoveryQueue.add(
      'scan',
      {
        jobId: id,
        orgId,
        cidrRange: job.cidrRange,
        protocols: job.protocols,
        timeout: opts.timeout ?? 5000,
        ports: opts.ports ?? [623, 443, 22, 80],
      },
      {
        attempts: 1,
        removeOnComplete: false,
        removeOnFail: false,
      },
    );

    await this.prisma.discoveryJob.update({
      where: { id },
      data: { options: { ...opts, queueJobId: String(bullJob.id) } },
    });

    return { message: 'Discovery job started', jobId: id, queueJobId: bullJob.id };
  }

  async getJobs(orgId: string, pagination: PaginationDto) {
    const where = { organizationId: orgId };

    const [items, total] = await Promise.all([
      this.prisma.discoveryJob.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: pagination.skip,
        take: pagination.limit,
        include: {
          _count: { select: { results: true } },
        },
      }),
      this.prisma.discoveryJob.count({ where }),
    ]);

    return paginate(items, total, pagination);
  }

  async getJob(id: string, orgId: string) {
    const job = await this.prisma.discoveryJob.findFirst({
      where: { id, organizationId: orgId },
      include: {
        _count: { select: { results: true } },
      },
    });

    if (!job) throw new NotFoundException('Discovery job not found');
    return job;
  }

  async cancelJob(id: string, orgId: string) {
    const job = await this.getJob(id, orgId);

    if (job.status !== 'RUNNING' && job.status !== 'PENDING') {
      return { message: 'Job is not running', status: job.status };
    }

    const queueJobId = this.jobOptions(job).queueJobId;
    if (queueJobId) {
      try {
        const bullJob = await this.discoveryQueue.getJob(queueJobId);
        if (bullJob) {
          await bullJob.discard();
          await bullJob.remove();
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.warn(`Failed to remove Bull job ${queueJobId}: ${msg}`);
      }
    }

    await this.prisma.discoveryJob.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });

    return { message: 'Discovery job cancelled' };
  }

  async getResults(jobId: string, orgId: string, pagination: PaginationDto) {
    // Verify job belongs to org
    await this.getJob(jobId, orgId);

    const where = { jobId };

    const [items, total] = await Promise.all([
      this.prisma.discoveryResult.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: pagination.skip,
        take: pagination.limit,
      }),
      this.prisma.discoveryResult.count({ where }),
    ]);

    return paginate(items, total, pagination);
  }

  async markJobComplete(
    id: string,
    stats: { discovered: number; failed: number; skipped: number },
  ) {
    await this.prisma.discoveryJob.update({
      where: { id },
      data: {
        status: 'COMPLETED',
        discoveredHosts: stats.discovered,
        totalHosts: stats.discovered + stats.failed + stats.skipped,
      },
    });
  }

  async markJobFailed(id: string, error: string) {
    await this.prisma.discoveryJob.update({
      where: { id },
      data: { status: 'FAILED', errorMessage: error },
    });
  }

  async importResult(resultId: string, orgId: string) {
    const result = await this.prisma.discoveryResult.findFirst({
      where: { id: resultId, job: { organizationId: orgId } },
    });
    if (!result) throw new NotFoundException('Discovery result not found');
    if (result.importedAssetId) {
      return { assetId: result.importedAssetId, alreadyImported: true };
    }

    const asset = await this.prisma.asset.create({
      data: {
        hostname: result.hostname ?? result.ipAddress ?? 'unknown',
        ipAddress: result.ipAddress ?? undefined,
        assetType: result.detectedType ?? 'SERVER',
        vendor: result.vendor ?? undefined,
        model: result.model ?? undefined,
        status: result.isOnline ? 'ONLINE' : 'OFFLINE',
        organizationId: orgId,
      },
    });

    await this.prisma.discoveryResult.update({
      where: { id: resultId },
      data: { importedAssetId: asset.id },
    });

    return { assetId: asset.id };
  }
}
