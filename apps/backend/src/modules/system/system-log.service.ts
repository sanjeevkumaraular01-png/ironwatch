import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { errorQueue, Tracked } from '../../common/ops/ops-registry';

/** Stores captured errors (counting repeats within a minute on one row) and serves Tools → Error logs. */
@Injectable()
export class SystemLogService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private flushing = false;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.flush(), 5_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async flush() {
    if (this.flushing || !errorQueue.length) return;
    this.flushing = true;
    const batch = errorQueue.splice(0, errorQueue.length);
    try {
      for (const e of batch) {
        const same = await this.prisma.systemLog.findFirst({
          where: { context: e.context ?? null, message: e.message, lastAt: { gt: new Date(e.at.getTime() - 60_000) } },
          select: { id: true },
        });
        if (same) await this.prisma.systemLog.update({ where: { id: same.id }, data: { count: { increment: 1 }, lastAt: e.at } });
        else await this.prisma.systemLog.create({ data: { level: e.level, context: e.context, message: e.message, stack: e.stack, firstAt: e.at, lastAt: e.at } });
      }
    } catch (err) {
      // Never through the logger: that would capture this error again
      console.warn(`Error log could not be saved: ${(err as Error).message}`);
    } finally {
      this.flushing = false;
    }
  }

  async list(q: { search?: string; context?: string; take?: number }) {
    const where = {
      ...(q.context && { context: q.context }),
      ...(q.search?.trim() && { message: { contains: q.search.trim(), mode: 'insensitive' as const } }),
    };
    const [items, total, contexts, last24h] = await Promise.all([
      this.prisma.systemLog.findMany({ where, orderBy: { lastAt: 'desc' }, take: Math.min(q.take ?? 200, 500) }),
      this.prisma.systemLog.count({ where }),
      this.prisma.systemLog.groupBy({ by: ['context'], _sum: { count: true }, orderBy: { _sum: { count: 'desc' } }, take: 30 }),
      this.prisma.systemLog.aggregate({ where: { lastAt: { gt: new Date(Date.now() - 86_400_000) } }, _sum: { count: true } }),
    ]);
    return { items, total, last24h: last24h._sum.count ?? 0, contexts: contexts.map((c) => ({ context: c.context, count: c._sum.count ?? 0 })) };
  }

  async clear() {
    const r = await this.prisma.systemLog.deleteMany({});
    return { deleted: r.count };
  }

  @Cron('0 15 3 * * *')
  @Tracked('Error log: delete after 30 days', 'daily')
  async prune() {
    await this.prisma.systemLog.deleteMany({ where: { lastAt: { lt: new Date(Date.now() - 30 * 86_400_000) } } });
  }
}
