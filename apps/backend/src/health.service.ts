import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { PrismaService } from './prisma/prisma.service';
import { EventsGateway } from './modules/events/events.gateway';
import { AgentTunnelService } from './modules/agents/agent-tunnel.service';

const QUEUES = ['monitoring', 'discovery', 'firmware'] as const;

type Check = { ok: boolean; ms?: number; error?: string; [k: string]: unknown };

const withTimeout = <T>(p: Promise<T>, ms: number, what: string) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${what} timed out after ${ms} ms`)), ms))]);

/**
 * Readiness: can this instance actually do its job? Used by Docker health checks and
 * external uptime monitors. Never includes secrets, hostnames of BMCs or credentials.
 */
@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private async timed(fn: () => Promise<Record<string, unknown> | void>, what: string): Promise<Check> {
    const t = Date.now();
    try {
      const extra = (await withTimeout(fn(), 3000, what)) ?? {};
      return { ok: true, ms: Date.now() - t, ...extra };
    } catch (err) {
      return { ok: false, ms: Date.now() - t, error: err instanceof Error ? err.message : String(err) };
    }
  }

  private queue(name: string): Queue | null {
    try {
      return this.moduleRef.get<Queue>(getQueueToken(name), { strict: false });
    } catch {
      return null;
    }
  }

  async readiness() {
    const database = await this.timed(async () => {
      await this.prisma.$queryRaw`SELECT 1`;
      const [migrations] = await this.prisma.$queryRaw<Array<{ count: bigint }>>`SELECT count(*)::bigint AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`.catch(
        () => [{ count: BigInt(-1) }],
      );
      return { migrationsApplied: Number(migrations.count) };
    }, 'database');

    const redis = await this.timed(async () => {
      const q = this.queue('monitoring');
      if (!q) throw new Error('queue client not available');
      const pong = await ((await q.client) as unknown as { ping(): Promise<string> }).ping();
      if (pong !== 'PONG') throw new Error(`unexpected reply ${pong}`);
    }, 'redis');

    const queues: Record<string, Check> = {};
    for (const name of QUEUES) {
      queues[name] = await this.timed(async () => {
        const q = this.queue(name);
        if (!q) throw new Error('not registered');
        const [counts, workers] = await Promise.all([q.getJobCounts(), q.getWorkers()]);
        if (workers.length === 0) throw new Error('no worker is processing this queue');
        return { workers: workers.length, ...counts };
      }, `queue ${name}`);
    }

    const websocket = await this.timed(async () => {
      const gw = this.moduleRef.get(EventsGateway, { strict: false });
      if (!gw?.server) throw new Error('gateway not started');
      return { clients: gw.server.engine?.clientsCount ?? 0 };
    }, 'websocket');

    // BMC connectivity as last seen by the monitoring worker (it polls every server)
    const bmc = await this.timed(async () => {
      const rows = await this.prisma.asset.groupBy({ by: ['status'], _count: { _all: true } });
      const byStatus = Object.fromEntries(rows.map((r) => [r.status, r._count._all]));
      const last = await this.prisma.metricReading.findFirst({ orderBy: { timestamp: 'desc' }, select: { timestamp: true } });
      let agentsOnline = 0;
      try {
        const tunnel = this.moduleRef.get(AgentTunnelService, { strict: false });
        const agents = await this.prisma.agent.findMany({ select: { id: true } });
        agentsOnline = agents.filter((a) => tunnel.isOnline(a.id)).length;
      } catch {
        // agents module not loaded
      }
      return { servers: byStatus, lastReadingAt: last?.timestamp ?? null, dcAgentsOnline: agentsOnline };
    }, 'bmc');

    // Database and Redis are required; a queue without a worker means jobs silently pile up
    const ok = database.ok && redis.ok && Object.values(queues).every((q) => q.ok) && websocket.ok;
    if (!ok) this.logger.warn(`Readiness failed: ${JSON.stringify({ database: database.ok, redis: redis.ok, websocket: websocket.ok })}`);
    return {
      status: ok ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      uptime: Math.round(process.uptime()),
      checks: { database, redis, queues, websocket, bmc },
    };
  }
}
