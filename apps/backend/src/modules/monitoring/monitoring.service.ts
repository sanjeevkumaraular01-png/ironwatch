import { Injectable, NotFoundException, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { MetricType as PrismaMetricType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access/access.service';
import { PaginationDto, paginate } from '../../common/dto/pagination.dto';
import { AssetsService } from '../assets/assets.service';

export type MetricType = 'CPU' | 'MEMORY' | 'DISK' | 'NETWORK' | 'TEMPERATURE' | 'POWER' | 'FAN';

const METRIC_TYPE_MAP: Record<MetricType, PrismaMetricType> = {
  CPU: 'CPU_USAGE',
  MEMORY: 'MEMORY_USAGE',
  DISK: 'DISK_USAGE',
  NETWORK: 'NETWORK_IN',
  TEMPERATURE: 'CPU_TEMP',
  POWER: 'POWER_USAGE',
  FAN: 'FAN_SPEED',
};

const METRIC_GROUPS: Record<string, PrismaMetricType[]> = {
  TEMPERATURE: ['CPU_TEMP', 'INLET_TEMP', 'EXHAUST_TEMP', 'AMBIENT_TEMP'],
  TEMP: ['CPU_TEMP', 'INLET_TEMP', 'EXHAUST_TEMP', 'AMBIENT_TEMP'],
  VOLTAGE: ['VOLTAGE_12V', 'VOLTAGE_5V', 'VOLTAGE_3V3', 'BATTERY_VOLTAGE'],
  POWER: ['POWER_USAGE', 'SYSTEM_WATTS'],
  NETWORK: ['NETWORK_IN', 'NETWORK_OUT'],
};

export function toPrismaMetricTypes(type?: string): PrismaMetricType[] | undefined {
  if (!type) return undefined;
  const upper = type.toUpperCase();
  if (upper in METRIC_GROUPS) return METRIC_GROUPS[upper];
  if (upper in METRIC_TYPE_MAP) return [METRIC_TYPE_MAP[upper as MetricType]];
  if ((Object.values(PrismaMetricType) as string[]).includes(upper)) return [upper as PrismaMetricType];
  return undefined;
}

@Injectable()
export class MonitoringService {
  private readonly logger = new Logger(MonitoringService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly assetsService: AssetsService,
    @InjectQueue('monitoring') private readonly monitoringQueue: Queue,
    private readonly access: AccessService,
  ) {}

  async collectMetrics(assetId: string): Promise<{ queued: boolean; jobId: string | undefined }> {
    const job = await this.monitoringQueue.add(
      'collect',
      { assetId },
      {
        attempts: 2,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: true,
        removeOnFail: false,
      },
    );
    return { queued: true, jobId: job.id };
  }

  async getMetrics(
    assetId: string,
    orgId: string,
    type: MetricType | undefined,
    from: Date,
    to: Date,
    pagination: PaginationDto,
  ) {
    // Verify asset belongs to org
    await this.assetsService.findOne(assetId, orgId);

    const metricTypes = toPrismaMetricTypes(type);
    const where = {
      assetId,
      ...(metricTypes && { metricType: metricTypes.length === 1 ? metricTypes[0] : { in: metricTypes } }),
      timestamp: { gte: from, lte: to },
    };

    const [items, total] = await Promise.all([
      this.prisma.metricReading.findMany({
        where,
        orderBy: { timestamp: 'desc' },
        skip: pagination.skip,
        take: pagination.limit,
      }),
      this.prisma.metricReading.count({ where }),
    ]);

    return paginate(items, total, pagination);
  }

  async getLatestMetrics(assetId: string, orgId: string) {
    await this.assetsService.findOne(assetId, orgId);

    const types: MetricType[] = ['CPU', 'MEMORY', 'DISK', 'NETWORK', 'TEMPERATURE', 'POWER', 'FAN'];

    const latest = await Promise.all(
      types.map((type) =>
        this.prisma.metricReading.findFirst({
          where: { assetId, metricType: METRIC_TYPE_MAP[type] },
          orderBy: { timestamp: 'desc' },
        }),
      ),
    );

    return Object.fromEntries(
      types.map((type, i) => [type.toLowerCase(), latest[i]]),
    );
  }

  async getDashboardMetrics(orgId: string) {
    const assets = await this.prisma.asset.findMany({
      where: { AND: [{ organizationId: orgId }, await this.access.assetWhere()] },
      select: { id: true, hostname: true, status: true },
    });

    const assetIds = assets.map((a) => a.id);

    const since = new Date(Date.now() - 5 * 60 * 1000);
    const [cpuMetrics, memMetrics, alertCount] = await Promise.all([
      this.prisma.metricReading.findMany({
        where: { assetId: { in: assetIds }, metricType: 'CPU_USAGE', timestamp: { gte: since } },
        orderBy: { timestamp: 'desc' },
        distinct: ['assetId'],
      }),
      this.prisma.metricReading.findMany({
        where: { assetId: { in: assetIds }, metricType: 'MEMORY_USAGE', timestamp: { gte: since } },
        orderBy: { timestamp: 'desc' },
        distinct: ['assetId'],
      }),
      this.prisma.alertEvent.count({
        where: { assetId: { in: assetIds }, status: 'OPEN' },
      }),
    ]);

    const avgCpu =
      cpuMetrics.length > 0 ? cpuMetrics.reduce((sum, m) => sum + m.value, 0) / cpuMetrics.length : null;

    const avgMem =
      memMetrics.length > 0 ? memMetrics.reduce((sum, m) => sum + m.value, 0) / memMetrics.length : null;

    return {
      totalAssets: assets.length,
      onlineAssets: assets.filter((a) => a.status === 'ONLINE').length,
      offlineAssets: assets.filter((a) => a.status === 'OFFLINE').length,
      avgCpuPercent: avgCpu !== null ? Math.round(avgCpu * 100) / 100 : null,
      avgMemoryPercent: avgMem !== null ? Math.round(avgMem * 100) / 100 : null,
      activeAlerts: alertCount,
      assets: assets.map((asset) => ({
        ...asset,
        cpu: cpuMetrics.find((m) => m.assetId === asset.id)?.value ?? null,
        memory: memMetrics.find((m) => m.assetId === asset.id)?.value ?? null,
      })),
    };
  }

  async saveMetric(assetId: string, type: MetricType, value: number, unit: string, metadata?: object) {
    return this.prisma.metricReading.create({
      data: {
        assetId,
        metricType: METRIC_TYPE_MAP[type],
        value,
        unit,
        labels: (metadata ?? {}) as object,
        timestamp: new Date(),
      },
    });
  }
}
