import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { ListBucketsCommand, S3Client } from '@aws-sdk/client-s3';
import type { Queue } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';
import { Tracked } from '../../common/ops/ops-registry';
import { AgentTunnelService } from '../agents/agent-tunnel.service';
import { EncryptionUtil } from '../../common/utils/encryption.util';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { isS3Admin, S3Actor } from './s3-access';
import { BACKUP_STUCK_MS, endpointProblem, ObjectEntry, planCopy, withoutPrefix, withPrefix } from './s3-ops';
import { listAllObjects, SeaweedEngine } from './seaweed';

export interface BackupInput {
  bucketId: string;
  name: string;
  destEndpoint: string;
  destRegion?: string | null;
  destBucket: string;
  destPrefix?: string | null;
  destAccessKey: string;
  destSecretKey: string;
  destPathStyle?: boolean;
  everyHours?: number;
}
export interface BackupJobData {
  backupId: string;
  runId: string;
  kind: 'BACKUP' | 'RESTORE';
  /** Restore only this prefix of the bucket ("" = everything) */
  prefix?: string;
}

const url = (v: string) => v.trim().replace(/\/+$/, '');

/**
 * Backups of a bucket to an S3-compatible destination outside the node. A job copies what the destination
 * lacks (by key, size and modification time) and never deletes there; a restore copies back what the bucket lacks.
 */
@Injectable()
export class S3BackupService {
  private readonly logger = new Logger(S3BackupService.name);
  private readonly encKey: string;

  /** How clients are made; tests replace them with fakes */
  engineFactory: (n: ConstructorParameters<typeof SeaweedEngine>[0], transport?: ConstructorParameters<typeof SeaweedEngine>[1]) => SeaweedEngine = (n, t) => new SeaweedEngine(n, t);
  destFactory: (d: { endpoint: string; region: string; accessKey: string; secretKey: string; pathStyle: boolean }) => S3Client = (d) =>
    new S3Client({ endpoint: d.endpoint, region: d.region, credentials: { accessKeyId: d.accessKey, secretAccessKey: d.secretKey }, forcePathStyle: d.pathStyle });
  /** How objects are listed on either side; tests replace it */
  lister: typeof listAllObjects = listAllObjects;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @InjectQueue('s3-backup') private readonly queue: Queue,
    config: ConfigService,
    private readonly tunnel?: AgentTunnelService,
  ) {
    this.encKey = config.get<string>('ENCRYPTION_KEY') ?? '';
  }

  private assertAdmin(actor: S3Actor) {
    if (!isS3Admin(actor)) throw new ForbiddenException('Only an owner or administrator manages backups');
  }

  private async own(id: string, orgId: string) {
    const b = await this.prisma.s3Backup.findFirst({ where: { id, organizationId: orgId }, include: { bucket: { include: { node: true } } } });
    if (!b) throw new NotFoundException('Backup not found');
    return b;
  }

  async list(orgId: string, actor: S3Actor) {
    this.assertAdmin(actor);
    const rows = await this.prisma.s3Backup.findMany({
      where: { organizationId: orgId },
      include: { bucket: { select: { id: true, name: true, node: { select: { name: true } } } }, runs: { orderBy: { startedAt: 'desc' }, take: 1 } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(({ destSecretKey: _s, ...b }) => ({ ...b, lastBytes: b.lastBytes === null ? null : Number(b.lastBytes), lastRun: b.runs[0] ? { ...b.runs[0], bytes: Number(b.runs[0].bytes) } : null, runs: undefined }));
  }

  /** Adds a backup; the destination is tried (list buckets) before it is stored. */
  async create(orgId: string, dto: BackupInput, actor: S3Actor) {
    this.assertAdmin(actor);
    const bucket = await this.prisma.s3Bucket.findFirst({ where: { id: dto.bucketId, organizationId: orgId }, include: { node: true } });
    if (!bucket) throw new NotFoundException('Bucket not found');
    const why = endpointProblem(dto.destEndpoint);
    if (why) throw new BadRequestException(`The destination endpoint ${why}, e.g. https://s3.eu-central-003.backblazeb2.com`);
    if (!dto.destBucket.trim()) throw new BadRequestException('Name the destination bucket');
    if (bucket.node.s3Url === url(dto.destEndpoint) || bucket.node.endpoint === url(dto.destEndpoint)) throw new BadRequestException('The destination must be outside this node: a backup on the same machine is lost with it');
    const dest = { endpoint: url(dto.destEndpoint), region: dto.destRegion?.trim() || 'us-east-1', accessKey: dto.destAccessKey.trim(), secretKey: dto.destSecretKey, pathStyle: dto.destPathStyle !== false };
    try {
      await this.destFactory(dest).send(new ListBucketsCommand({}));
    } catch (err) {
      throw new BadRequestException(`The destination did not accept that key: ${err instanceof Error ? err.message : err}`);
    }
    const b = await this.prisma.s3Backup.create({
      data: {
        organizationId: orgId,
        bucketId: bucket.id,
        name: dto.name.trim(),
        destEndpoint: dest.endpoint,
        destRegion: dest.region,
        destBucket: dto.destBucket.trim(),
        destPrefix: (dto.destPrefix ?? '').replace(/^\/+/, ''),
        destAccessKey: dest.accessKey,
        destSecretKey: EncryptionUtil.encrypt(dest.secretKey, this.encKey),
        destPathStyle: dest.pathStyle,
        everyHours: Math.min(Math.max(dto.everyHours ?? 24, 1), 24 * 7),
        createdById: actor.sub,
      },
    });
    await this.audit.log({ orgId, userId: actor.sub, action: 'S3_BACKUP_CREATE', resource: 's3-bucket', resourceId: bucket.id, newValue: { name: b.name, dest: `${b.destEndpoint}/${b.destBucket}/${b.destPrefix}`, everyHours: b.everyHours } });
    return { id: b.id, name: b.name };
  }

  async update(id: string, orgId: string, dto: { enabled?: boolean; everyHours?: number; name?: string }, actor: S3Actor) {
    this.assertAdmin(actor);
    await this.own(id, orgId);
    const b = await this.prisma.s3Backup.update({ where: { id }, data: { ...(dto.enabled !== undefined && { enabled: dto.enabled }), ...(dto.everyHours && { everyHours: Math.min(Math.max(dto.everyHours, 1), 24 * 7) }), ...(dto.name && { name: dto.name.trim() }) } });
    await this.audit.log({ orgId, userId: actor.sub, action: 'S3_BACKUP_UPDATE', resource: 's3-bucket', resourceId: b.bucketId, newValue: dto });
    return { updated: true };
  }

  async remove(id: string, orgId: string, actor: S3Actor) {
    this.assertAdmin(actor);
    const b = await this.own(id, orgId);
    await this.prisma.s3Backup.delete({ where: { id } });
    await this.audit.log({ orgId, userId: actor.sub, action: 'S3_BACKUP_DELETE', resource: 's3-bucket', resourceId: b.bucketId, oldValue: { name: b.name } });
    return { deleted: true };
  }

  async runs(id: string, orgId: string, actor: S3Actor) {
    this.assertAdmin(actor);
    await this.own(id, orgId);
    const rows = await this.prisma.s3BackupRun.findMany({ where: { backupId: id }, orderBy: { startedAt: 'desc' }, take: 50 });
    return rows.map((r) => ({ ...r, bytes: Number(r.bytes) }));
  }

  /** Queues a backup (or a restore) now. */
  async start(id: string, orgId: string, kind: 'BACKUP' | 'RESTORE', actor: S3Actor | null, prefix = '') {
    if (actor) this.assertAdmin(actor);
    const b = await this.own(id, orgId);
    const running = await this.prisma.s3BackupRun.findFirst({ where: { backupId: id, status: 'RUNNING' }, orderBy: { startedAt: 'desc' } });
    if (running) {
      if (Date.now() - running.startedAt.getTime() < BACKUP_STUCK_MS) throw new ConflictException(`A ${running.kind.toLowerCase()} of this backup is still running`);
      await this.prisma.s3BackupRun.update({ where: { id: running.id }, data: { status: 'FAILED', finishedAt: new Date(), error: 'Did not finish in 6 hours' } });
    }
    const run = await this.prisma.s3BackupRun.create({ data: { backupId: id, kind } });
    await this.prisma.s3Backup.update({ where: { id }, data: { lastStatus: 'RUNNING', ...(kind === 'BACKUP' && { lastRunAt: new Date() }) } });
    await this.queue.add(kind.toLowerCase(), { backupId: id, runId: run.id, kind, prefix } satisfies BackupJobData, { attempts: 1, removeOnComplete: 100, removeOnFail: 100 });
    if (actor) await this.audit.log({ orgId, userId: actor.sub, action: kind === 'BACKUP' ? 'S3_BACKUP_RUN' : 'S3_BACKUP_RESTORE', resource: 's3-bucket', resourceId: b.bucketId, newValue: { name: b.name, prefix } });
    return { runId: run.id };
  }

  @Interval(10 * 60_000)
  @Tracked('S3 Workspace: backups that are due', 'every 10 min')
  async startDue() {
    const due = await this.prisma.s3Backup.findMany({ where: { enabled: true }, select: { id: true, organizationId: true, name: true, everyHours: true, lastRunAt: true } });
    let started = 0;
    for (const b of due) {
      if (b.lastRunAt && Date.now() - b.lastRunAt.getTime() < b.everyHours * 3_600_000) continue;
      try {
        await this.start(b.id, b.organizationId, 'BACKUP', null);
        started++;
      } catch (err) {
        this.logger.debug(`Backup ${b.name}: ${err instanceof Error ? err.message : err}`);
      }
    }
    return { started };
  }

  // ── The work itself (called by the queue processor) ────────────────────────

  async execute(data: BackupJobData) {
    const b = await this.prisma.s3Backup.findUnique({ where: { id: data.backupId }, include: { bucket: { include: { node: true } } } });
    if (!b) return;
    const run = await this.prisma.s3BackupRun.findUnique({ where: { id: data.runId } });
    if (!run || run.status !== 'RUNNING') return;
    const n = b.bucket.node;
    const engine = this.engineFactory({ s3Url: n.s3Url, iamUrl: n.iamUrl, filerUrl: n.filerUrl, masterUrl: n.masterUrl, accessKey: n.adminAccessKey, secretKey: EncryptionUtil.decrypt(n.adminSecretKey, this.encKey) }, n.agentId && this.tunnel ? { httpAgent: this.tunnel.httpAgentFor(n.agentId) } : undefined);
    const dest = this.destFactory({ endpoint: b.destEndpoint, region: b.destRegion, accessKey: b.destAccessKey, secretKey: EncryptionUtil.decrypt(b.destSecretKey, this.encKey), pathStyle: b.destPathStyle });
    const prefix = (data.prefix ?? '').replace(/^\/+/, '');
    let scanned = 0;
    let copied = 0;
    let skipped = 0;
    let bytes = 0;
    const progress = () => this.prisma.s3BackupRun.update({ where: { id: run.id }, data: { scanned, copied, skipped, bytes: BigInt(bytes) } }).catch(() => undefined);
    try {
      if (data.kind === 'BACKUP') {
        const source = await this.lister(engine.s3, b.bucket.name, prefix);
        const have = (await this.lister(dest, b.destBucket, withPrefix(b.destPrefix, prefix))).map((o) => ({ ...o, key: withoutPrefix(b.destPrefix, o.key) ?? o.key }));
        const plan = planCopy(source, have);
        scanned = source.length;
        skipped = plan.skipped;
        for (const o of plan.copy) {
          const obj = await engine.getObject(b.bucket.name, o.key);
          await engine.putObjectTo(dest, b.destBucket, withPrefix(b.destPrefix, o.key), obj.body, obj.contentType ?? undefined, obj.contentLength ?? o.size);
          copied++;
          bytes += o.size;
          if (copied % 25 === 0) await progress();
        }
      } else {
        // Restore: what the destination holds under the prefix and the bucket lacks (or holds in another size)
        const stored = (await this.lister(dest, b.destBucket, withPrefix(b.destPrefix, prefix))).map((o) => ({ ...o, key: withoutPrefix(b.destPrefix, o.key) ?? o.key }));
        const current = await this.lister(engine.s3, b.bucket.name, prefix);
        const plan = planCopy(stored, current, true);
        scanned = stored.length;
        skipped = plan.skipped;
        for (const o of plan.copy) {
          const obj = await engine.getObjectFrom(dest, b.destBucket, withPrefix(b.destPrefix, o.key));
          await engine.putObject(b.bucket.name, o.key, obj.body, obj.contentType ?? undefined, obj.contentLength ?? o.size);
          copied++;
          bytes += o.size;
          if (copied % 25 === 0) await progress();
        }
      }
      await this.prisma.s3BackupRun.update({ where: { id: run.id }, data: { status: 'OK', finishedAt: new Date(), scanned, copied, skipped, bytes: BigInt(bytes) } });
      await this.prisma.s3Backup.update({ where: { id: b.id }, data: { lastStatus: 'OK', lastError: null, ...(data.kind === 'BACKUP' && { lastObjects: scanned, lastBytes: BigInt(bytes) }) } });
      this.logger.log(`${data.kind} "${b.name}" (${b.bucket.name}): ${copied} copied, ${skipped} unchanged, ${scanned} scanned, ${bytes} bytes`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.prisma.s3BackupRun.update({ where: { id: run.id }, data: { status: 'FAILED', finishedAt: new Date(), scanned, copied, skipped, bytes: BigInt(bytes), error: message } });
      await this.prisma.s3Backup.update({ where: { id: b.id }, data: { lastStatus: 'FAILED', lastError: message } });
      this.logger.warn(`${data.kind} "${b.name}" failed: ${message}`);
      await this.notifications
        .notifyOrganization(b.organizationId, {
          title: `${data.kind === 'BACKUP' ? 'Backup' : 'Restore'} "${b.name}" failed`,
          message: `Bucket ${b.bucket.name} → ${b.destEndpoint}/${b.destBucket}: ${message}. ${copied} object(s) were copied before it stopped; the next run continues where it left off.`,
          severity: 'WARNING',
          ruleName: 'S3 Workspace',
          link: '/s3/backups',
          timestamp: new Date(),
        })
        .catch(() => undefined);
    }
    return { scanned, copied, skipped, bytes };
  }
}
