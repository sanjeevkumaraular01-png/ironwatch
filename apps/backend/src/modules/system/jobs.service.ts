import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { jobRegistry } from '../../common/ops/ops-registry';
import { PrismaService } from '../../prisma/prisma.service';

const QUEUE_LABEL: Record<string, string> = {
  monitoring: 'Health checks (one job per server)',
  discovery: 'Discovery scans',
  firmware: 'Firmware updates',
  's3-backup': 'S3 Workspace backups and restores',
};

/** Scheduled jobs (runs, duration, last error) and the work queues (waiting, running, failed). */
@Injectable()
export class JobsService {
  private readonly queues: Record<string, Queue>;

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('monitoring') monitoring: Queue,
    @InjectQueue('discovery') discovery: Queue,
    @InjectQueue('firmware') firmware: Queue,
    @InjectQueue('s3-backup') s3Backup: Queue,
  ) {
    this.queues = { monitoring, discovery, firmware, 's3-backup': s3Backup };
  }

  async overview() {
    const scheduled = [...jobRegistry.values()].sort((a, b) => a.name.localeCompare(b.name)).map((j) => ({ ...j, ok: !j.lastError }));
    const queues = await Promise.all(
      Object.entries(this.queues).map(async ([name, q]) => {
        const [counts, failed] = await Promise.all([q.getJobCounts(), q.getFailed(0, 19)]);
        return {
          name,
          label: QUEUE_LABEL[name] ?? name,
          counts,
          failed: failed.map((j) => ({
            id: String(j.id),
            name: j.name,
            target: (j.data as { assetId?: string; hostname?: string } | undefined)?.hostname ?? (j.data as { assetId?: string } | undefined)?.assetId ?? null,
            reason: j.failedReason?.slice(0, 500) ?? null,
            attempts: j.attemptsMade,
            at: j.finishedOn ? new Date(j.finishedOn) : null,
          })),
        };
      }),
    );
    // Show server names instead of ids
    const ids = [...new Set(queues.flatMap((q) => q.failed.map((f) => f.target)).filter((t): t is string => !!t))];
    const names = new Map((await this.prisma.asset.findMany({ where: { id: { in: ids } }, select: { id: true, hostname: true } })).map((a) => [a.id, a.hostname]));
    for (const q of queues) for (const f of q.failed) if (f.target && names.get(f.target)) f.target = names.get(f.target)!;
    return { scheduled, queues };
  }

  private queue(name: string) {
    const q = this.queues[name];
    if (!q) throw new NotFoundException('Queue not found');
    return q;
  }

  async retry(queue: string, id: string) {
    const job = await this.queue(queue).getJob(id);
    if (!job) throw new NotFoundException('Job not found');
    await job.retry();
    return { retried: true };
  }

  /** Removes failed jobs from the list (they do not run again). */
  async clearFailed(queue: string) {
    const removed = await this.queue(queue).clean(0, 10_000, 'failed');
    return { removed: removed.length };
  }
}
