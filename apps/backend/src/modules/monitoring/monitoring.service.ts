import { Injectable, NotFoundException, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { MetricType as PrismaMetricType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access/access.service';
import { PaginationDto, paginate } from '../../common/dto/pagination.dto';
import { AssetsService } from '../assets/assets.service';
import { DASHBOARD_TYPES, DASHBOARD_WINDOW_MS, DashboardReading, normalizePowerState, summarizeAsset } from './monitoring.dashboard';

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

  /**
   * The Monitoring page: the fleet as the BMCs report it in the last 15 minutes (power draw, inlet and
   * CPU temperature, fans, flagged sensors, power state). CPU / memory use is only known for Proxmox
   * nodes and vSphere hosts; a BMC does not see the operating system, so for a plain server it is null.
   */
  async getDashboardMetrics(orgId: string) {
    const assets = await this.prisma.asset.findMany({
      where: { AND: [{ organizationId: orgId }, await this.access.assetWhere()] },
      select: {
        id: true,
        hostname: true,
        ipAddress: true,
        status: true,
        ipmiData: { select: { powerState: true } },
        redfishData: { select: { powerState: true } },
        vmwareHostData: { select: { powerState: true } },
      },
    });
    const assetIds = assets.map((a) => a.id);

    const since = new Date(Date.now() - DASHBOARD_WINDOW_MS);
    const [rows, alertCount] = await Promise.all([
      this.prisma.metricReading.findMany({
        where: { assetId: { in: assetIds }, metricType: { in: DASHBOARD_TYPES }, timestamp: { gte: since } },
        select: { assetId: true, metricType: true, name: true, value: true, status: true, timestamp: true },
        orderBy: { timestamp: 'desc' },
        take: 100_000,
      }),
      this.prisma.alertEvent.count({ where: { assetId: { in: assetIds }, status: 'OPEN' } }),
    ]);

    const byAsset = new Map<string, DashboardReading[]>();
    for (const r of rows) {
      const list = byAsset.get(r.assetId);
      if (list) list.push(r);
      else byAsset.set(r.assetId, [r]);
    }

    const rank = { critical: 0, warning: 1 } as Record<string, number>;
    const list = assets
      .map(({ ipmiData, redfishData, vmwareHostData, ...asset }) => ({
        ...asset,
        powerState: normalizePowerState(redfishData?.powerState ?? ipmiData?.powerState ?? vmwareHostData?.powerState),
        ...summarizeAsset(byAsset.get(asset.id) ?? []),
      }))
      .sort(
        (x, y) =>
          (rank[x.problem ?? ''] ?? 2) - (rank[y.problem ?? ''] ?? 2) ||
          Number(y.status === 'OFFLINE') - Number(x.status === 'OFFLINE') ||
          (x.hostname ?? x.ipAddress ?? '').localeCompare(y.hostname ?? y.ipAddress ?? ''),
      );

    const avg = (values: number[]) => (values.length ? Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 100) / 100 : null);
    const withWatts = list.filter((a) => a.powerWatts != null);
    const inlets = list.filter((a) => a.inletTempC != null);
    const hottest = inlets.sort((x, y) => y.inletTempC! - x.inletTempC!)[0];

    return {
      totalAssets: assets.length,
      onlineAssets: assets.filter((a) => a.status === 'ONLINE').length,
      offlineAssets: assets.filter((a) => a.status === 'OFFLINE').length,
      activeAlerts: alertCount,
      /** Sum of the servers' power draw and how many of them report one */
      power: { totalWatts: withWatts.reduce((s, a) => s + a.powerWatts!, 0), servers: withWatts.length },
      hottestInlet: hottest ? { assetId: hottest.id, hostname: hottest.hostname ?? hottest.ipAddress, tempC: hottest.inletTempC } : null,
      avgInletTempC: avg(inlets.map((a) => a.inletTempC!)),
      sensorProblems: { critical: list.filter((a) => a.problem === 'critical').length, warning: list.filter((a) => a.problem === 'warning').length },
      /** Servers with no reading in the window (a BMC that answers nothing, or IPMI with no SDR access) */
      notReporting: list.filter((a) => a.lastReadingAt == null).length,
      windowMinutes: DASHBOARD_WINDOW_MS / 60_000,
      avgCpuPercent: avg(list.filter((a) => a.cpu != null).map((a) => a.cpu!)),
      avgMemoryPercent: avg(list.filter((a) => a.memory != null).map((a) => a.memory!)),
      assets: list,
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
