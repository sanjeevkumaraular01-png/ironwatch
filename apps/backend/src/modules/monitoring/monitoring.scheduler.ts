import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Tracked } from '../../common/ops/ops-registry';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression, SchedulerRegistry } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';
import { ProxmoxService } from '../proxmox/proxmox.service';

@Injectable()
export class MonitoringScheduler implements OnModuleInit {
  private readonly logger = new Logger(MonitoringScheduler.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly schedulerRegistry: SchedulerRegistry,
    private readonly proxmoxService: ProxmoxService,
    @InjectQueue('monitoring') private readonly monitoringQueue: Queue,
  ) {}

  onModuleInit() {
    const intervalSec = Math.max(30, this.configService.get<number>('monitoring.collectIntervalSeconds', 300));
    const timer = setInterval(() => void this.collectAll(), intervalSec * 1000);
    timer.unref();
    this.schedulerRegistry.addInterval('monitoring-collect', timer);
    this.logger.log(`Metric collection scheduled every ${intervalSec}s`);

    // First pass shortly after boot so dashboards fill without waiting a full interval
    setTimeout(() => void this.collectAll(), 20_000).unref();
  }

  @Tracked('Health checks: queue all servers', 'every 5 min')
  async collectAll(orgId?: string): Promise<{ queued: number; clustersSynced: number }> {
    if (this.running) return { queued: 0, clustersSynced: 0 };
    this.running = true;
    try {
      let clustersSynced = 0;
      const clusters = await this.prisma.proxmoxCluster.findMany({
        where: { isActive: true, ...(orgId && { organizationId: orgId }) },
        select: { id: true, organizationId: true, name: true },
      });
      for (const c of clusters) {
        try {
          await this.proxmoxService.syncCluster(c.id, c.organizationId);
          clustersSynced++;
        } catch (err) {
          this.logger.warn(`Proxmox sync for ${c.name} failed: ${err instanceof Error ? err.message : err}`);
        }
      }

      const assets = await this.prisma.asset.findMany({
        where: { isManaged: true, ...(orgId && { organizationId: orgId }) },
        select: { id: true },
      });
      for (const a of assets) {
        await this.monitoringQueue.add(
          'collect',
          { assetId: a.id },
          { jobId: `collect-${a.id}-${Math.floor(Date.now() / 60_000)}`, attempts: 1, removeOnComplete: true, removeOnFail: 50 },
        );
      }
      this.logger.log(`Queued metric collection for ${assets.length} assets (${clustersSynced} Proxmox clusters synced)`);
      return { queued: assets.length, clustersSynced };
    } finally {
      this.running = false;
    }
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  @Tracked('Old sensor readings: delete', 'daily 03:00')
  async pruneOldReadings() {
    const days = this.configService.get<number>('monitoring.metricsRetentionDays', 90);
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const result = await this.prisma.metricReading.deleteMany({ where: { timestamp: { lt: cutoff } } });
    if (result.count > 0) this.logger.log(`Pruned ${result.count} metric readings older than ${days} days`);
  }
}
