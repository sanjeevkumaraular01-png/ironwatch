import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access/access.service';
import { AgentTunnelService } from '../agents/agent-tunnel.service';
import { Tracked } from '../../common/ops/ops-registry';
import { EncryptionUtil } from '../../common/utils/encryption.util';
import { NotificationsService } from '../notifications/notifications.service';
import { nodeNotices } from './s3-ops';
import { SeaweedEngine } from './seaweed';

const DAY_MS = 86_400_000;
const today = () => new Date(new Date().toISOString().slice(0, 10));

/**
 * Operations for S3 Workspace: an S3 check on every node, notices when a node goes away, the S3 check fails or
 * a disk fills up (once per change, through the organization's alert channels), and one usage row per bucket
 * and day for the Usage page.
 */
@Injectable()
export class S3OpsService {
  private readonly logger = new Logger(S3OpsService.name);
  private readonly encKey: string;
  private running = false;

  /** How a node's engine client is made; tests replace it with a fake */
  engineFactory: (n: ConstructorParameters<typeof SeaweedEngine>[0], transport?: ConstructorParameters<typeof SeaweedEngine>[1]) => SeaweedEngine = (n, t) => new SeaweedEngine(n, t);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly notifications: NotificationsService,
    config: ConfigService,
    private readonly tunnel?: AgentTunnelService,
  ) {
    this.encKey = config.get<string>('ENCRYPTION_KEY') ?? '';
  }

  /** Every node: list buckets with the admin key (the S3 check), then the notices its state calls for. */
  @Interval(5 * 60_000)
  @Tracked('S3 Workspace: S3 check, alerts and usage per node', 'every 5 min')
  async checkAll() {
    if (this.running) return;
    this.running = true;
    try {
      const nodes = await this.prisma.s3Node.findMany({ include: { targets: true } });
      for (const n of nodes) await this.checkNode(n).catch((err) => this.logger.warn(`Node ${n.name}: ${err instanceof Error ? err.message : err}`));
      await this.recordUsage();
    } finally {
      this.running = false;
    }
  }

  async checkNode(n: { id: string; organizationId: string; name: string; state: string; lastError: string | null; announced: Prisma.JsonValue; s3Url: string; iamUrl: string | null; filerUrl: string; masterUrl: string | null; adminAccessKey: string; adminSecretKey: string; agentId?: string | null; installState?: string | null; targets: Array<{ name: string; diskType: string; capacityBytes: bigint | null; usedBytes: bigint | null }> }) {
    let probeState = 'OK';
    let probeError: string | null = null;
    if (n.installState === 'INSTALLING') return { probeState: 'SKIPPED', notices: 0 }; // not there yet
    if (n.state !== 'OFFLINE') {
      try {
        const transport = n.agentId && this.tunnel ? { httpAgent: this.tunnel.httpAgentFor(n.agentId) } : undefined;
        await this.engineFactory({ s3Url: n.s3Url, iamUrl: n.iamUrl, filerUrl: n.filerUrl, masterUrl: n.masterUrl, accessKey: n.adminAccessKey, secretKey: EncryptionUtil.decrypt(n.adminSecretKey, this.encKey) }, transport).listBuckets();
      } catch (err) {
        probeState = 'FAIL';
        probeError = err instanceof Error ? err.message : String(err);
      }
    }
    const { notices, announced } = nodeNotices(
      {
        name: n.name,
        state: n.state,
        lastError: n.lastError,
        probeState,
        probeError,
        targets: n.targets.map((t) => ({ name: t.name, diskType: t.diskType, capacityBytes: t.capacityBytes === null ? null : Number(t.capacityBytes), usedBytes: t.usedBytes === null ? null : Number(t.usedBytes) })),
      },
      (n.announced && typeof n.announced === 'object' && !Array.isArray(n.announced) ? (n.announced as Record<string, string>) : {}),
    );
    await this.prisma.s3Node.update({ where: { id: n.id }, data: { probeState, probeError, probedAt: new Date(), announced } });
    for (const notice of notices) {
      this.logger.log(`Node ${n.name}: ${notice.title}`);
      await this.notifications
        .notifyOrganization(n.organizationId, { title: notice.title, message: notice.message, severity: notice.severity, ruleName: 'S3 Workspace', link: '/s3', timestamp: new Date() })
        .catch((err) => this.logger.warn(`Notice "${notice.title}" not sent: ${err instanceof Error ? err.message : err}`));
    }
    return { probeState, notices: notices.length };
  }

  /** Today's row per bucket: bytes and objects as last read from the engine (egress is added as it happens). */
  async recordUsage() {
    const date = today();
    const buckets = await this.prisma.s3Bucket.findMany({ select: { id: true, organizationId: true, sizeBytes: true, objectCount: true } });
    for (const b of buckets) {
      await this.prisma.s3UsageDaily.upsert({
        where: { bucketId_date: { bucketId: b.id, date } },
        create: { organizationId: b.organizationId, bucketId: b.id, date, bytes: b.sizeBytes, objects: b.objectCount },
        update: { bytes: b.sizeBytes, objects: b.objectCount },
      });
    }
  }

  /** Bytes that left a bucket through IronWatch (a download in the file manager or through a share link). */
  async recordEgress(orgId: string, bucketId: string, bytes: number) {
    if (!(bytes > 0)) return;
    const date = today();
    await this.prisma.s3UsageDaily
      .upsert({
        where: { bucketId_date: { bucketId, date } },
        create: { organizationId: orgId, bucketId, date, egressBytes: BigInt(Math.round(bytes)), downloads: 1 },
        update: { egressBytes: { increment: BigInt(Math.round(bytes)) }, downloads: { increment: 1 } },
      })
      .catch(() => undefined);
  }

  /** Usage per bucket over the last `days` days, for the Usage page and the CSV. */
  async usage(orgId: string, days = 30) {
    await this.access.assertUnrestricted();
    const since = new Date(Date.now() - (Math.min(Math.max(days, 1), 365) - 1) * DAY_MS);
    since.setUTCHours(0, 0, 0, 0);
    const [buckets, rows] = await Promise.all([
      this.prisma.s3Bucket.findMany({ where: { organizationId: orgId }, select: { id: true, name: true, sizeBytes: true, objectCount: true, node: { select: { name: true } } }, orderBy: { name: 'asc' } }),
      this.prisma.s3UsageDaily.findMany({ where: { organizationId: orgId, date: { gte: since } }, orderBy: { date: 'asc' } }),
    ]);
    return buckets.map((b) => {
      const mine = rows.filter((r) => r.bucketId === b.id);
      const egress = mine.reduce((n, r) => n + Number(r.egressBytes), 0);
      const downloads = mine.reduce((n, r) => n + r.downloads, 0);
      // Average stored bytes over the period: what a storage bill is made of
      const avgBytes = mine.length ? Math.round(mine.reduce((n, r) => n + Number(r.bytes), 0) / mine.length) : Number(b.sizeBytes);
      return {
        bucketId: b.id,
        name: b.name,
        node: b.node.name,
        bytes: Number(b.sizeBytes),
        objects: b.objectCount,
        avgBytes,
        egressBytes: egress,
        downloads,
        days: mine.map((r) => ({ date: r.date.toISOString().slice(0, 10), bytes: Number(r.bytes), objects: r.objects, egressBytes: Number(r.egressBytes), downloads: r.downloads })),
      };
    });
  }

  /** The same as CSV, one line per bucket and day. */
  async usageCsv(orgId: string, days = 30) {
    const rows = await this.usage(orgId, days);
    const lines = ['bucket,node,date,bytes,objects,egress_bytes,downloads'];
    for (const b of rows) for (const d of b.days) lines.push([b.name, b.node, d.date, d.bytes, d.objects, d.egressBytes, d.downloads].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','));
    return lines.join('\n') + '\n';
  }
}
