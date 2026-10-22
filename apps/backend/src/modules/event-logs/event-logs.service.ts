import { Injectable } from '@nestjs/common';
import { LogSeverity, LogSource, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access/access.service';
import { PaginationDto, paginate } from '../../common/dto/pagination.dto';
import { AssetsService } from '../assets/assets.service';

export type EventSeverity = LogSeverity;
export type EventSource = LogSource;

export interface EventLogFilters {
  severity?: string;
  source?: string;
  from?: Date;
  to?: Date;
  search?: string;
}

function asEnum<T extends string>(values: readonly T[], value?: string): T | undefined {
  if (!value) return undefined;
  const upper = value.toUpperCase() as T;
  return values.includes(upper) ? upper : undefined;
}

@Injectable()
export class EventLogsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly assetsService: AssetsService,
    private readonly access: AccessService,
  ) {}

  async createLog(
    assetId: string,
    source: EventSource,
    severity: EventSeverity,
    message: string,
    details?: Record<string, unknown>,
  ) {
    return this.prisma.eventLog.create({
      data: {
        assetId,
        source,
        severity,
        message,
        details: (details ?? {}) as Prisma.InputJsonValue,
        occurredAt: new Date(),
      },
    });
  }

  private buildWhere(base: Prisma.EventLogWhereInput, filters?: EventLogFilters): Prisma.EventLogWhereInput {
    const severity = asEnum(Object.values(LogSeverity), filters?.severity);
    const source = asEnum(Object.values(LogSource), filters?.source);
    return {
      ...base,
      ...(severity && { severity }),
      ...(source && { source }),
      ...(filters?.search && {
        message: { contains: filters.search, mode: 'insensitive' as const },
      }),
      ...((filters?.from || filters?.to) && {
        occurredAt: {
          ...(filters?.from && { gte: filters.from }),
          ...(filters?.to && { lte: filters.to }),
        },
      }),
    };
  }

  async getLogs(assetId: string, orgId: string, pagination: PaginationDto, filters?: EventLogFilters) {
    await this.assetsService.findOne(assetId, orgId);
    const where = this.buildWhere({ assetId }, filters);

    const [items, total] = await Promise.all([
      this.prisma.eventLog.findMany({
        where,
        orderBy: { occurredAt: 'desc' },
        skip: pagination.skip,
        take: pagination.limit,
      }),
      this.prisma.eventLog.count({ where }),
    ]);

    return paginate(items, total, pagination);
  }

  async getOrgLogs(orgId: string, pagination: PaginationDto, filters?: EventLogFilters) {
    const where = this.buildWhere({ asset: { AND: [{ organizationId: orgId }, await this.access.assetWhere()] } }, filters);

    const [items, total] = await Promise.all([
      this.prisma.eventLog.findMany({
        where,
        orderBy: { occurredAt: 'desc' },
        skip: pagination.skip,
        take: pagination.limit,
        include: {
          asset: { select: { id: true, hostname: true, ipAddress: true } },
        },
      }),
      this.prisma.eventLog.count({ where }),
    ]);

    return paginate(items, total, pagination);
  }

  async getLogStats(orgId: string) {
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const where: Prisma.EventLogWhereInput = { asset: { AND: [{ organizationId: orgId }, await this.access.assetWhere()] }, occurredAt: { gte: since24h } };

    const [bySeverity, recentCount] = await Promise.all([
      this.prisma.eventLog.groupBy({
        by: ['severity'],
        where,
        _count: { severity: true },
      }),
      this.prisma.eventLog.count({ where }),
    ]);

    return {
      last24h: recentCount,
      bySeverity: Object.fromEntries(bySeverity.map((s) => [s.severity, s._count.severity])),
    };
  }
}
