import { BadRequestException, Injectable, NotFoundException, Logger, Optional } from '@nestjs/common';
import { AssetsService } from '../assets/assets.service';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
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
  /** Scan a private network through this DC agent */
  agentId?: string;
}

const ipNum = (ip: string) => ip.split('.').reduce((n, o) => n * 256 + Number(o), 0);
/** Is every address of cidr inside net (both a.b.c.d/n)? */
export function cidrWithin(cidr: string, net: string) {
  const [a, pa] = cidr.split('/');
  const [b, pb] = net.split('/');
  const p1 = Number(pa ?? 32);
  const p2 = Number(pb ?? 32);
  if (p1 < p2) return false;
  const size = 2 ** (32 - p2);
  return Math.floor(ipNum(a) / size) === Math.floor(ipNum(b) / size);
}

@Injectable()
export class DiscoveryService {
  private readonly logger = new Logger(DiscoveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('discovery') private readonly discoveryQueue: Queue,
    @Optional() private readonly assets?: AssetsService,
  ) {}

  async createJob(orgId: string, dto: CreateDiscoveryJobDto, userId: string) {
    const cidr = String(dto.cidrRange ?? '').trim();
    if (!/^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/.test(cidr)) throw new BadRequestException('Enter the network to scan, e.g. 10.12.14.0/24');
    const base = cidr.split('/')[0];
    const prefix = Number(cidr.split('/')[1]);
    let agentId: string | undefined;
    if (dto.agentId) {
      // Through a DC agent: only networks that agent is allowed to reach, at most 1024 addresses
      const agent = await this.prisma.agent.findFirst({ where: { id: dto.agentId, organizationId: orgId }, select: { id: true, name: true, allowedNetworks: true } });
      if (!agent) throw new BadRequestException('DC agent not found');
      if (prefix < 22) throw new BadRequestException('Through a DC agent, scan at most a /22 (1024 addresses) at a time');
      if (agent.allowedNetworks.length && !agent.allowedNetworks.some((n) => cidrWithin(cidr, n))) {
        throw new BadRequestException(`DC agent "${agent.name}" may only reach ${agent.allowedNetworks.join(', ')}; ${cidr} is outside that`);
      }
      agentId = agent.id;
    } else if (privateBmcRequiresAgent() && isPrivateAddress(base)) {
      // Scanning a private network from the cloud server would mean a direct route to it
      throw new BadRequestException(`${cidr} is a private network: choose the DC agent that sits in that network under "Scan through".`);
    }
    const validProtocols = new Set(Object.values(DiscoveryProtocol));
    const protocols = (dto.protocols ?? ['IPMI', 'REDFISH', 'SSH'])
      .map((p) => p.toUpperCase())
      .filter((p): p is DiscoveryProtocol => validProtocols.has(p as DiscoveryProtocol));

    const job = await this.prisma.discoveryJob.create({
      data: {
        name: dto.name,
        cidrRange: cidr,
        protocols,
        status: 'PENDING',
        organizationId: orgId,
        createdById: userId,
        options: { timeout: dto.timeout ?? 5000, ports: dto.ports ?? [623, 443, 22, 80], ...(agentId && { agentId }) },
      },
    });

    return job;
  }

  private jobOptions(job: { options: unknown }): { timeout?: number; ports?: number[]; queueJobId?: string; agentId?: string } {
    return (job.options ?? {}) as { timeout?: number; ports?: number[]; queueJobId?: string; agentId?: string };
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
        agentId: opts.agentId,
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

    // Already in IronWatch (same BMC or IP): link to it instead of adding a duplicate
    const existing = result.ipAddress
      ? await this.prisma.asset.findFirst({ where: { organizationId: orgId, OR: [{ ipmiAddress: result.ipAddress }, { ipAddress: result.ipAddress }] }, select: { id: true, hostname: true } })
      : null;
    if (existing) {
      await this.prisma.discoveryResult.update({ where: { id: resultId }, data: { importedAssetId: existing.id } });
      return { assetId: existing.id, alreadyExists: true, hostname: existing.hostname };
    }

    const job = await this.prisma.discoveryJob.findUnique({ where: { id: result.jobId }, select: { options: true } });
    const agentId = this.jobOptions(job ?? { options: {} }).agentId;
    const isBmc = result.detectedType === 'BMC';
    const asset = await this.prisma.asset.create({
      data: {
        hostname: result.hostname ?? (isBmc && result.model ? `${result.model} ${result.ipAddress}` : result.ipAddress) ?? 'unknown',
        ipAddress: result.ipAddress ?? undefined,
        // A BMC found by the scan is the server's management address, reached the way the scan reached it
        ...(isBmc && { ipmiAddress: result.ipAddress ?? undefined }),
        ...(agentId && { agentId }),
        assetType: result.detectedType ?? 'SERVER',
        vendor: result.vendor ?? undefined,
        model: result.model ?? undefined,
        // Not "Online" until IronWatch has read it with its BMC login
        status: 'UNKNOWN',
        organizationId: orgId,
      },
    });

    await this.prisma.discoveryResult.update({
      where: { id: resultId },
      data: { importedAssetId: asset.id },
    });

    return { assetId: asset.id };
  }

  /**
   * Undo an import: deletes the servers this scan created, but only those nobody has worked on yet (no login,
   * no hardware read). Servers that already existed and were only linked are never touched.
   */
  async removeImports(jobId: string, orgId: string, userId: string) {
    await this.getJob(jobId, orgId);
    const results = await this.prisma.discoveryResult.findMany({ where: { jobId, importedAssetId: { not: null } }, select: { id: true, importedAssetId: true, processedAt: true } });
    let removed = 0;
    const kept: string[] = [];
    for (const r of results) {
      const asset = await this.prisma.asset.findFirst({
        where: { id: r.importedAssetId!, organizationId: orgId },
        select: { id: true, hostname: true, createdAt: true, _count: { select: { credentials: true } }, hardwareInventory: { select: { assetId: true } } },
      });
      if (!asset) {
        await this.prisma.discoveryResult.update({ where: { id: r.id }, data: { importedAssetId: null } });
        continue;
      }
      const createdByScan = !!r.processedAt && asset.createdAt >= r.processedAt;
      if (!createdByScan || asset._count.credentials > 0 || asset.hardwareInventory) {
        kept.push(asset.hostname ?? asset.id);
        continue;
      }
      if (this.assets) await this.assets.remove(asset.id, orgId, userId);
      else await this.prisma.asset.delete({ where: { id: asset.id } });
      await this.prisma.discoveryResult.update({ where: { id: r.id }, data: { importedAssetId: null } });
      removed++;
    }
    this.logger.log(`Scan ${jobId}: removed ${removed} imported servers, kept ${kept.length}`);
    return { removed, kept };
  }
}
