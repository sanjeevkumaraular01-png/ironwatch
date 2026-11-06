import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import * as argon2 from 'argon2';
import type { Readable } from 'stream';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access/access.service';
import { Tracked } from '../../common/ops/ops-registry';
import { EncryptionUtil } from '../../common/utils/encryption.util';
import { AgentTunnelService } from '../agents/agent-tunnel.service';
import { AuditService } from '../audit/audit.service';
import { S3OpsService } from './s3-ops.service';
import { allowed, bucketActions, canListFiles, canOpen, isS3Admin, S3Actor, UserGrant, visibleFolders } from './s3-access';
import { endpointProblem, keyProblem } from './s3-ops';
import { GRANT_ACTIONS, isValidBucketName, SeaweedEngine } from './seaweed';

export interface NodeInput {
  name: string;
  endpoint: string;
  s3Url: string;
  filerUrl: string;
  masterUrl?: string | null;
  iamUrl?: string | null;
  adminAccessKey: string;
  adminSecretKey: string;
}
export interface GrantInput {
  bucketId: string;
  prefix?: string;
  actions: string[];
  expiresAt?: string | null;
}

const POLICY_NAME = 'ironwatch';
const url = (v: string) => v.trim().replace(/\/+$/, '');
const STAFF_ROLES = ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'] as const;
/** A share link lives at most this long */
const SHARE_MAX_HOURS = 24 * 30;

/**
 * S3 Workspace: SeaweedFS nodes IronWatch manages, their disks as storage targets, buckets pinned to a target,
 * scoped access keys whose rights live in the engine's IAM, grants for portal users, and a file manager.
 */
@Injectable()
export class S3Service {
  private readonly logger = new Logger(S3Service.name);
  private readonly encKey: string;
  private refreshing = false;

  /** How a node's engine client is made; tests replace it with a fake */
  engineFactory: (n: ConstructorParameters<typeof SeaweedEngine>[0], transport?: ConstructorParameters<typeof SeaweedEngine>[1]) => SeaweedEngine = (n, t) => new SeaweedEngine(n, t);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    config: ConfigService,
    private readonly ops?: S3OpsService,
    private readonly tunnel?: AgentTunnelService,
  ) {
    this.encKey = config.get<string>('ENCRYPTION_KEY') ?? '';
  }

  // ── Who may do what ────────────────────────────────────────────────────────

  /** Managing nodes, buckets, keys and grants: owners and admins. */
  private assertAdmin(actor: S3Actor) {
    if (!isS3Admin(actor)) throw new ForbiddenException('Only an owner or administrator can do this in S3 Workspace');
  }

  /** The grants of a portal user (null for admins: they need none). */
  private async userGrants(orgId: string, actor: S3Actor): Promise<UserGrant[] | null> {
    if (isS3Admin(actor)) return null;
    return this.prisma.s3Grant.findMany({ where: { organizationId: orgId, userId: actor.sub }, select: { bucketId: true, prefix: true, actions: true, expiresAt: true } });
  }

  // ── Nodes ──────────────────────────────────────────────────────────────────

  private async ownNode(id: string, orgId: string) {
    const n = await this.prisma.s3Node.findFirst({ where: { id, organizationId: orgId } });
    if (!n) throw new NotFoundException('Storage node not found');
    return n;
  }

  private engine(n: { s3Url: string; iamUrl: string | null; filerUrl: string; masterUrl: string | null; adminAccessKey: string; adminSecretKey: string; agentId?: string | null }) {
    // A node installed through a DC agent listens on its own 127.0.0.1: every byte goes through that agent
    const transport = n.agentId && this.tunnel ? { httpAgent: this.tunnel.httpAgentFor(n.agentId) } : undefined;
    return this.engineFactory({ s3Url: n.s3Url, iamUrl: n.iamUrl, filerUrl: n.filerUrl, masterUrl: n.masterUrl, accessKey: n.adminAccessKey, secretKey: EncryptionUtil.decrypt(n.adminSecretKey, this.encKey) }, transport);
  }

  async nodes(orgId: string) {
    await this.access.assertUnrestricted();
    const rows = await this.prisma.s3Node.findMany({
      where: { organizationId: orgId },
      include: { targets: { orderBy: { diskType: 'asc' } }, _count: { select: { buckets: true, keys: { where: { revokedAt: null } } } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(({ adminSecretKey: _secret, ...n }) => ({
      ...n,
      targets: n.targets.map((t) => ({ ...t, capacityBytes: t.capacityBytes === null ? null : Number(t.capacityBytes), usedBytes: t.usedBytes === null ? null : Number(t.usedBytes) })),
      buckets: n._count.buckets,
      keys: n._count.keys,
    }));
  }

  /** Registers a node that already runs an engine: the addresses are tried before anything is stored. */
  async addNode(orgId: string, dto: NodeInput, actor: S3Actor) {
    this.assertAdmin(actor);
    for (const [k, v] of [['s3Url', dto.s3Url], ['filerUrl', dto.filerUrl], ['endpoint', dto.endpoint], ['masterUrl', dto.masterUrl], ['iamUrl', dto.iamUrl]] as const) {
      if (!v) continue;
      const why = endpointProblem(v);
      if (why) throw new BadRequestException(`${k} ${why}, e.g. http://s3-lab:8333`);
    }
    const probe = this.engineFactory({ s3Url: url(dto.s3Url), iamUrl: dto.iamUrl ? url(dto.iamUrl) : null, filerUrl: url(dto.filerUrl), masterUrl: dto.masterUrl ? url(dto.masterUrl) : null, accessKey: dto.adminAccessKey.trim(), secretKey: dto.adminSecretKey });
    let buckets: string[];
    try {
      buckets = await probe.listBuckets();
    } catch (err) {
      throw new BadRequestException(`The engine did not answer at ${url(dto.s3Url)} with that key: ${err instanceof Error ? err.message : err}`);
    }
    const node = await this.prisma.s3Node.create({
      data: {
        organizationId: orgId,
        name: dto.name.trim(),
        endpoint: url(dto.endpoint),
        s3Url: url(dto.s3Url),
        filerUrl: url(dto.filerUrl),
        masterUrl: dto.masterUrl ? url(dto.masterUrl) : null,
        iamUrl: dto.iamUrl ? url(dto.iamUrl) : null,
        adminAccessKey: dto.adminAccessKey.trim(),
        adminSecretKey: EncryptionUtil.encrypt(dto.adminSecretKey, this.encKey),
        state: 'ONLINE',
        lastSeenAt: new Date(),
      },
    });
    await this.audit.log({ orgId, userId: actor.sub, action: 'S3_NODE_ADD', resource: 's3-node', resourceId: node.id, newValue: { name: node.name, endpoint: node.endpoint, buckets: buckets.length } });
    await this.refreshNode(node.id).catch((err) => this.logger.warn(`Node ${node.name}: first refresh failed: ${err instanceof Error ? err.message : err}`));
    return { id: node.id, name: node.name, bucketsFound: buckets.length };
  }

  async removeNode(id: string, orgId: string, actor: S3Actor) {
    this.assertAdmin(actor);
    const n = await this.ownNode(id, orgId);
    const buckets = await this.prisma.s3Bucket.count({ where: { nodeId: id } });
    if (buckets) throw new ConflictException(`This node still has ${buckets} bucket${buckets === 1 ? '' : 's'} in IronWatch; delete them first (the data on the engine is not touched by removing the node)`);
    await this.prisma.s3Node.delete({ where: { id } });
    await this.audit.log({ orgId, userId: actor.sub, action: 'S3_NODE_REMOVE', resource: 's3-node', resourceId: id, oldValue: { name: n.name } });
    return { removed: true };
  }

  /**
   * Reads a node: version, its disks as storage targets, bytes and objects per bucket; buckets that exist on the
   * engine but not in IronWatch are adopted, buckets IronWatch knows that the engine lost are marked.
   */
  async refreshNode(id: string) {
    const n = await this.prisma.s3Node.findUnique({ where: { id } });
    if (!n) return;
    const engine = this.engine(n);
    try {
      const [names, master] = await Promise.all([engine.listBuckets(), engine.masterStatus()]);
      let version = master.version;
      const usage = new Map<string, { bytes: number; files: number }>();
      for (const dn of master.dataNodes) {
        const vs = await engine.volumeStatus(dn).catch((err) => {
          this.logger.warn(`Node ${n.name}: volume server ${dn}: ${err instanceof Error ? err.message : err}`);
          return null;
        });
        if (!vs) continue;
        version = version ?? vs.version;
        for (const d of vs.disks) {
          await this.prisma.s3StorageTarget.upsert({
            where: { nodeId_diskType: { nodeId: id, diskType: d.diskType } },
            create: { nodeId: id, name: d.diskType.toUpperCase(), diskType: d.diskType, path: d.dir, capacityBytes: d.allBytes === null ? null : BigInt(Math.round(d.allBytes)), usedBytes: d.usedBytes === null ? null : BigInt(Math.round(d.usedBytes)), state: 'HEALTHY' },
            update: { path: d.dir, capacityBytes: d.allBytes === null ? null : BigInt(Math.round(d.allBytes)), usedBytes: d.usedBytes === null ? null : BigInt(Math.round(d.usedBytes)), state: 'HEALTHY' },
          });
        }
        for (const [b, u] of vs.buckets) {
          const cur = usage.get(b) ?? { bytes: 0, files: 0 };
          usage.set(b, { bytes: cur.bytes + u.bytes, files: cur.files + u.files });
        }
      }
      const before = await this.prisma.s3Bucket.findMany({ where: { nodeId: id }, select: { name: true } });
      const knownNames = new Set(before.map((b) => b.name));
      for (const name of names) {
        if (knownNames.has(name)) continue;
        await this.prisma.s3Bucket.create({ data: { organizationId: n.organizationId, nodeId: id, name, state: 'ACTIVE' } });
        this.logger.log(`Node ${n.name}: adopted bucket "${name}" that exists on the engine`);
      }
      // Sizes for every bucket, the adopted ones included
      const known = await this.prisma.s3Bucket.findMany({ where: { nodeId: id }, select: { id: true, name: true, state: true } });
      for (const b of known) {
        const u = usage.get(b.name);
        const gone = !names.includes(b.name) && b.state !== 'CREATING' && b.state !== 'DELETING';
        await this.prisma.s3Bucket.update({
          where: { id: b.id },
          data: gone
            ? { state: 'ERROR', lastError: 'The engine no longer has this bucket' }
            : { sizeBytes: BigInt(Math.max(0, Math.round(u?.bytes ?? 0))), objectCount: Math.max(0, u?.files ?? 0), ...(b.state === 'ERROR' && { state: 'ACTIVE', lastError: null }) },
        });
      }
      await this.prisma.s3Node.update({ where: { id }, data: { state: 'ONLINE', lastSeenAt: new Date(), lastError: null, engineVersion: version ?? undefined } });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.prisma.s3Node.update({ where: { id }, data: { state: 'OFFLINE', lastError: message } });
      this.logger.warn(`Node ${n.name}: ${message}`);
    }
  }

  @Interval(5 * 60_000)
  @Tracked('S3 Workspace: read every storage node', 'every 5 min')
  async refreshAll() {
    if (this.refreshing) return;
    this.refreshing = true;
    try {
      for (const n of await this.prisma.s3Node.findMany({ select: { id: true } })) await this.refreshNode(n.id);
    } finally {
      this.refreshing = false;
    }
  }

  // ── Buckets ────────────────────────────────────────────────────────────────

  private async ownBucket(id: string, orgId: string) {
    const b = await this.prisma.s3Bucket.findFirst({ where: { id, organizationId: orgId }, include: { node: true, target: true } });
    if (!b) throw new NotFoundException('Bucket not found');
    return b;
  }

  /** Admins: every bucket. Members and viewers: the buckets they were granted, with what they may do there. */
  async buckets(orgId: string, actor: S3Actor) {
    const grants = await this.userGrants(orgId, actor);
    const rows = await this.prisma.s3Bucket.findMany({
      where: { organizationId: orgId, ...(grants && { id: { in: [...new Set(grants.map((g) => g.bucketId))] } }) },
      include: { node: { select: { id: true, name: true, endpoint: true, state: true } }, target: { select: { id: true, name: true, diskType: true } }, _count: { select: { grants: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return rows
      .map((b) => ({ ...b, sizeBytes: Number(b.sizeBytes), grants: b._count.grants, myActions: grants ? bucketActions(grants, b.id) : ['Read', 'Write', 'List', 'Tagging'] }))
      .filter((b) => b.myActions.length > 0);
  }

  async createBucket(orgId: string, dto: { nodeId: string; name: string; targetId?: string | null }, actor: S3Actor) {
    this.assertAdmin(actor);
    const name = dto.name.trim().toLowerCase();
    if (!isValidBucketName(name)) throw new BadRequestException('A bucket name is 3–63 lowercase letters, digits and hyphens, starting and ending with a letter or digit');
    const node = await this.ownNode(dto.nodeId, orgId);
    const target = dto.targetId ? await this.prisma.s3StorageTarget.findFirst({ where: { id: dto.targetId, nodeId: node.id } }) : null;
    if (dto.targetId && !target) throw new BadRequestException('That storage target is not on this node');
    if (await this.prisma.s3Bucket.findFirst({ where: { nodeId: node.id, name } })) throw new ConflictException(`Bucket "${name}" already exists on ${node.name}`);
    const engine = this.engine(node);
    if (await engine.bucketExists(name)) throw new ConflictException(`The engine already has a bucket "${name}"; refresh the node to adopt it`);
    const bucket = await this.prisma.s3Bucket.create({ data: { organizationId: orgId, nodeId: node.id, targetId: target?.id ?? null, name, state: 'CREATING', createdById: actor.sub } });
    try {
      // The pin comes first so the very first write lands on the chosen disk
      if (target) await engine.pinBucket(name, target.diskType);
      await engine.createBucket(name);
      await this.prisma.s3Bucket.update({ where: { id: bucket.id }, data: { state: 'ACTIVE' } });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.prisma.s3Bucket.update({ where: { id: bucket.id }, data: { state: 'ERROR', lastError: message } });
      throw new BadRequestException(`The engine could not create the bucket: ${message}`);
    }
    await this.audit.log({ orgId, userId: actor.sub, action: 'S3_BUCKET_CREATE', resource: 's3-bucket', resourceId: bucket.id, newValue: { name, node: node.name, target: target?.diskType ?? null } });
    return { id: bucket.id, name };
  }

  async deleteBucket(id: string, orgId: string, force: boolean, actor: S3Actor) {
    this.assertAdmin(actor);
    const b = await this.ownBucket(id, orgId);
    const engine = this.engine(b.node);
    if (!force) {
      const first = await engine.listObjects(b.name, '', undefined, 1).catch(() => null);
      if (first && (first.files.length || first.folders.length)) throw new ConflictException(`Bucket "${b.name}" still has objects; delete them first, or delete the bucket with everything in it`);
    }
    await this.prisma.s3Bucket.update({ where: { id }, data: { state: 'DELETING' } });
    let deleted = { deletedObjects: 0 };
    try {
      if (await engine.bucketExists(b.name)) deleted = await engine.deleteBucket(b.name, force);
      await engine.pinBucket(b.name, null).catch(() => undefined);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.prisma.s3Bucket.update({ where: { id }, data: { state: 'ERROR', lastError: message } });
      throw new BadRequestException(`The engine could not delete the bucket: ${message}`);
    }
    await this.prisma.s3Bucket.delete({ where: { id } });
    await this.audit.log({ orgId, userId: actor.sub, action: 'S3_BUCKET_DELETE', resource: 's3-bucket', resourceId: id, oldValue: { name: b.name, node: b.node.name, deletedObjects: deleted.deletedObjects } });
    // Keys that had grants on it lose them: their engine policies are rebuilt
    for (const k of await this.prisma.s3AccessKey.findMany({ where: { nodeId: b.nodeId, revokedAt: null }, select: { id: true } })) await this.syncPolicy(k.id).catch(() => undefined);
    return { deleted: true, deletedObjects: deleted.deletedObjects };
  }

  // ── Objects (the file manager) ─────────────────────────────────────────────

  private cleanPrefix(p: string | undefined) {
    const s = (p ?? '').replace(/^\/+/, '');
    const why = keyProblem(s, { allowEmpty: true });
    if (why) throw new BadRequestException(`That path ${why}`);
    return s;
  }

  private cleanKey(k: string) {
    const s = (k ?? '').replace(/^\/+/, '');
    const why = keyProblem(s);
    if (why) throw new BadRequestException(`That object key ${why}`);
    return s;
  }

  /** Throws 403 when a member's grants do not cover `key` with `action`; admins pass. */
  private async assertMay(orgId: string, actor: S3Actor, bucketId: string, key: string, action: 'Read' | 'Write' | 'List') {
    const grants = await this.userGrants(orgId, actor);
    if (grants && !allowed(grants, bucketId, key, action)) throw new ForbiddenException(`You may not ${action === 'Read' ? 'download' : action === 'Write' ? 'change' : 'list'} ${key || 'this bucket'}; ask an administrator for access`);
  }

  async listObjects(bucketId: string, orgId: string, actor: S3Actor, prefix?: string, token?: string) {
    const b = await this.ownBucket(bucketId, orgId);
    const p = this.cleanPrefix(prefix);
    const grants = await this.userGrants(orgId, actor);
    if (grants && !canOpen(grants, b.id, p)) throw new ForbiddenException(`You may not open ${p || 'this bucket'}; ask an administrator for access`);
    const listing = await this.engine(b.node).listObjects(b.name, p, token);
    const actions = grants ? bucketActions(grants, b.id) : ['Read', 'Write', 'List', 'Tagging'];
    return {
      bucket: { id: b.id, name: b.name, node: b.node.name },
      prefix: p,
      folders: grants ? visibleFolders(grants, b.id, listing.folders) : listing.folders,
      files: grants && !canListFiles(grants, b.id, p) ? [] : listing.files,
      nextToken: listing.nextToken,
      /** What the person may do right here */
      can: { read: !grants || allowed(grants, b.id, p, 'Read'), write: !grants || allowed(grants, b.id, p, 'Write') },
      actions,
    };
  }

  async uploadObject(bucketId: string, orgId: string, key: string, body: Readable, contentType: string | undefined, contentLength: number | undefined, actor: S3Actor) {
    const b = await this.ownBucket(bucketId, orgId);
    const k = this.cleanKey(key);
    await this.assertMay(orgId, actor, b.id, k, 'Write');
    await this.engine(b.node).putObject(b.name, k, body, contentType, contentLength);
    await this.audit.log({ orgId, userId: actor.sub, action: 'S3_OBJECT_UPLOAD', resource: 's3-bucket', resourceId: b.id, newValue: { key: k, bytes: contentLength ?? null } });
    return { key: k };
  }

  async createFolder(bucketId: string, orgId: string, prefix: string, actor: S3Actor) {
    const b = await this.ownBucket(bucketId, orgId);
    const p = this.cleanPrefix(prefix).replace(/\/+$/, '') + '/';
    if (p === '/') throw new BadRequestException('Name the folder');
    await this.assertMay(orgId, actor, b.id, p, 'Write');
    await this.engine(b.node).putObject(b.name, p, '');
    return { prefix: p };
  }

  async downloadObject(bucketId: string, orgId: string, key: string, actor: S3Actor) {
    const b = await this.ownBucket(bucketId, orgId);
    const k = this.cleanKey(key);
    await this.assertMay(orgId, actor, b.id, k, 'Read');
    const obj = await this.engine(b.node).getObject(b.name, k);
    void this.ops?.recordEgress(orgId, b.id, obj.contentLength ?? 0);
    return { ...obj, fileName: k.split('/').pop() || 'file' };
  }

  async deleteObjects(bucketId: string, orgId: string, keys: string[], actor: S3Actor) {
    const b = await this.ownBucket(bucketId, orgId);
    const engine = this.engine(b.node);
    const all: string[] = [];
    for (const raw of keys) {
      const k = this.cleanKey(raw);
      await this.assertMay(orgId, actor, b.id, k, 'Write');
      if (k.endsWith('/')) all.push(...(await engine.keysUnder(b.name, k)), k);
      else all.push(k);
    }
    const unique = [...new Set(all)];
    if (unique.length) await engine.deleteObjects(b.name, unique);
    await this.audit.log({ orgId, userId: actor.sub, action: 'S3_OBJECT_DELETE', resource: 's3-bucket', resourceId: b.id, oldValue: { keys: unique.slice(0, 50), count: unique.length } });
    return { deleted: unique.length };
  }

  // ── Access keys and their grants ───────────────────────────────────────────

  async keys(orgId: string) {
    await this.access.assertUnrestricted();
    const rows = await this.prisma.s3AccessKey.findMany({
      where: { organizationId: orgId },
      include: { node: { select: { id: true, name: true, endpoint: true } }, grants: { include: { bucket: { select: { id: true, name: true } } } } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(({ secretKey: _secret, ...k }) => k);
  }

  private checkGrants(grants: GrantInput[]) {
    if (!grants.length) throw new BadRequestException('Give at least one bucket');
    for (const g of grants) {
      const actions = g.actions.filter((a) => (GRANT_ACTIONS as readonly string[]).includes(a));
      if (!actions.length) throw new BadRequestException('Each grant needs at least one of Read, Write, List, Tagging');
      if (g.prefix && (g.prefix.includes('..') || g.prefix.length > 512)) throw new BadRequestException('Bad prefix');
      if (g.expiresAt && Number.isNaN(new Date(g.expiresAt).getTime())) throw new BadRequestException('Bad expiry date');
    }
  }

  private grantRows(orgId: string, grants: GrantInput[], owner: { keyId?: string; userId?: string }) {
    return grants.map((g) => ({
      organizationId: orgId,
      ...owner,
      bucketId: g.bucketId,
      prefix: this.cleanPrefix(g.prefix),
      actions: g.actions.filter((a) => (GRANT_ACTIONS as readonly string[]).includes(a)),
      expiresAt: g.expiresAt ? new Date(g.expiresAt) : null,
    }));
  }

  /** A scoped key: an IAM user with one policy built from its grants; the secret is returned once and kept encrypted. */
  async createKey(orgId: string, dto: { nodeId: string; name: string; grants: GrantInput[]; expiresAt?: string | null }, actor: S3Actor) {
    this.assertAdmin(actor);
    const node = await this.ownNode(dto.nodeId, orgId);
    if (!node.iamUrl) throw new BadRequestException(`Node ${node.name} has no IAM address: start its engine with -iam and set the IAM URL on the node`);
    this.checkGrants(dto.grants);
    const buckets = await this.prisma.s3Bucket.findMany({ where: { id: { in: dto.grants.map((g) => g.bucketId) }, nodeId: node.id, organizationId: orgId } });
    if (buckets.length !== new Set(dto.grants.map((g) => g.bucketId)).size) throw new BadRequestException('Every bucket of a grant must be on this node');
    const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
    if (expiresAt && Number.isNaN(expiresAt.getTime())) throw new BadRequestException('Bad expiry date');
    const engine = this.engine(node);
    // The engine user is named after the key, not the person: it stays unique when a key is made twice with one name
    const userName = `iw-${dto.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'key'}-${EncryptionUtil.generateToken(4)}`;
    const created = await engine.createUserWithKey(userName);
    const key = await this.prisma.s3AccessKey.create({
      data: {
        organizationId: orgId,
        nodeId: node.id,
        name: dto.name.trim(),
        accessKey: created.accessKey,
        secretKey: EncryptionUtil.encrypt(created.secretKey, this.encKey),
        engineUser: userName,
        createdById: actor.sub,
        expiresAt,
        grants: { create: this.grantRows(orgId, dto.grants, {}) },
      },
    });
    await this.syncPolicy(key.id);
    await this.audit.log({ orgId, userId: actor.sub, action: 'S3_KEY_CREATE', resource: 's3-key', resourceId: key.id, newValue: { name: key.name, accessKey: key.accessKey, node: node.name, grants: dto.grants.length } });
    return { id: key.id, name: key.name, accessKey: created.accessKey, secretKey: created.secretKey, endpoint: node.endpoint, userName };
  }

  /** Rewrites the engine policy of a key from its grants. */
  private async syncPolicy(keyId: string) {
    const k = await this.prisma.s3AccessKey.findUnique({ where: { id: keyId }, include: { node: true, grants: { include: { bucket: { select: { name: true } } } } } });
    if (!k || k.revokedAt) return;
    await this.engine(k.node).putUserPolicy(k.engineUser, POLICY_NAME, k.grants.filter((g) => !g.expiresAt || g.expiresAt > new Date()).map((g) => ({ bucket: g.bucket.name, prefix: g.prefix, actions: g.actions })));
  }

  async setGrants(keyId: string, orgId: string, grants: GrantInput[], actor: S3Actor) {
    this.assertAdmin(actor);
    const k = await this.prisma.s3AccessKey.findFirst({ where: { id: keyId, organizationId: orgId }, include: { node: true } });
    if (!k) throw new NotFoundException('Key not found');
    if (k.revokedAt) throw new ConflictException('This key is revoked');
    this.checkGrants(grants);
    const buckets = await this.prisma.s3Bucket.findMany({ where: { id: { in: grants.map((g) => g.bucketId) }, nodeId: k.nodeId } });
    if (buckets.length !== new Set(grants.map((g) => g.bucketId)).size) throw new BadRequestException("Every bucket of a grant must be on the key's node");
    await this.prisma.$transaction([this.prisma.s3Grant.deleteMany({ where: { keyId } }), this.prisma.s3Grant.createMany({ data: this.grantRows(orgId, grants, { keyId }) })]);
    await this.syncPolicy(keyId);
    await this.audit.log({ orgId, userId: actor.sub, action: 'S3_GRANT_SET', resource: 's3-key', resourceId: keyId, newValue: { grants: grants.length } });
    return { updated: true };
  }

  async revokeKey(keyId: string, orgId: string, actor: S3Actor) {
    this.assertAdmin(actor);
    const k = await this.prisma.s3AccessKey.findFirst({ where: { id: keyId, organizationId: orgId }, include: { node: true } });
    if (!k) throw new NotFoundException('Key not found');
    if (k.revokedAt) return { revoked: true };
    await this.engine(k.node).deleteUser(k.engineUser, POLICY_NAME);
    await this.prisma.s3AccessKey.update({ where: { id: keyId }, data: { revokedAt: new Date() } });
    await this.audit.log({ orgId, userId: actor.sub, action: 'S3_KEY_REVOKE', resource: 's3-key', resourceId: keyId, oldValue: { name: k.name, accessKey: k.accessKey } });
    return { revoked: true };
  }

  // ── Team: grants for portal users ──────────────────────────────────────────

  /** Every staff member of the organization with their S3 grants (owners and admins need none). */
  async team(orgId: string, actor: S3Actor) {
    this.assertAdmin(actor);
    const [members, grants] = await Promise.all([
      this.prisma.organizationMember.findMany({
        where: { organizationId: orgId, isActive: true, role: { in: [...STAFF_ROLES] } },
        select: { userId: true, role: true, user: { select: { email: true, username: true, firstName: true, lastName: true, isActive: true } } },
        orderBy: { joinedAt: 'asc' },
      }),
      this.prisma.s3Grant.findMany({ where: { organizationId: orgId, userId: { not: null } }, include: { bucket: { select: { id: true, name: true } } }, orderBy: { createdAt: 'asc' } }),
    ]);
    return members.map((m) => ({
      userId: m.userId,
      role: m.role,
      email: m.user.email,
      name: [m.user.firstName, m.user.lastName].filter(Boolean).join(' ') || m.user.username,
      active: m.user.isActive,
      everything: m.role === 'OWNER' || m.role === 'ADMIN',
      grants: grants.filter((g) => g.userId === m.userId).map((g) => ({ id: g.id, bucket: g.bucket, prefix: g.prefix, actions: g.actions, expiresAt: g.expiresAt })),
    }));
  }

  /** Replaces a member's grants (an empty list takes everything away). */
  async setMemberGrants(orgId: string, userId: string, grants: GrantInput[], actor: S3Actor) {
    this.assertAdmin(actor);
    const m = await this.prisma.organizationMember.findFirst({ where: { organizationId: orgId, userId, isActive: true, role: { in: [...STAFF_ROLES] } }, select: { role: true } });
    if (!m) throw new NotFoundException('That person is not a member of this organization');
    if (m.role === 'OWNER' || m.role === 'ADMIN') throw new BadRequestException('Owners and administrators already have every bucket');
    if (grants.length) {
      this.checkGrants(grants);
      const buckets = await this.prisma.s3Bucket.findMany({ where: { id: { in: grants.map((g) => g.bucketId) }, organizationId: orgId }, select: { id: true } });
      if (buckets.length !== new Set(grants.map((g) => g.bucketId)).size) throw new BadRequestException('Every bucket of a grant must be in this organization');
    }
    await this.prisma.$transaction([
      this.prisma.s3Grant.deleteMany({ where: { organizationId: orgId, userId } }),
      ...(grants.length ? [this.prisma.s3Grant.createMany({ data: this.grantRows(orgId, grants, { userId }) })] : []),
    ]);
    await this.audit.log({ orgId, userId: actor.sub, action: 'S3_MEMBER_GRANT_SET', resource: 'user', resourceId: userId, newValue: { grants: grants.map((g) => ({ bucketId: g.bucketId, prefix: g.prefix ?? '', actions: g.actions })) } });
    return { updated: true, grants: grants.length };
  }

  // ── Share links (served through IronWatch, so they can be revoked) ─────────

  /**
   * A link to one object for people without an account: it expires, may need a password, and can be revoked
   * because every download goes through IronWatch, not straight to the engine.
   */
  async createShare(bucketId: string, orgId: string, dto: { key: string; expiresInHours?: number; password?: string | null }, actor: S3Actor) {
    const b = await this.ownBucket(bucketId, orgId);
    const k = this.cleanKey(dto.key);
    if (k.endsWith('/')) throw new BadRequestException('Share a file, not a folder');
    await this.assertMay(orgId, actor, b.id, k, 'Read');
    const hours = Math.min(Math.max(Math.round(dto.expiresInHours ?? 24 * 7), 1), SHARE_MAX_HOURS);
    const password = dto.password?.trim() || null;
    if (password && password.length < 4) throw new BadRequestException('A link password has at least 4 characters');
    const token = EncryptionUtil.generateToken(24);
    const share = await this.prisma.s3ShareLink.create({
      data: {
        organizationId: orgId,
        bucketId: b.id,
        objectKey: k,
        token,
        passwordHash: password ? await argon2.hash(password) : null,
        expiresAt: new Date(Date.now() + hours * 3_600_000),
        createdById: actor.sub,
      },
    });
    await this.audit.log({ orgId, userId: actor.sub, action: 'S3_SHARE_CREATE', resource: 's3-bucket', resourceId: b.id, newValue: { key: k, hours, password: !!password, shareId: share.id } });
    return { id: share.id, token, path: `/s/${token}`, expiresAt: share.expiresAt, password: !!password };
  }

  /** Admins see every link of the organization; a member their own. */
  async shares(orgId: string, actor: S3Actor) {
    const rows = await this.prisma.s3ShareLink.findMany({
      where: { organizationId: orgId, ...(isS3Admin(actor) ? {} : { createdById: actor.sub }) },
      include: { bucket: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    const now = Date.now();
    return rows.map(({ passwordHash, token, ...s }) => ({
      ...s,
      path: `/s/${token}`,
      password: !!passwordHash,
      state: s.revokedAt ? 'revoked' : s.expiresAt.getTime() < now ? 'expired' : 'active',
    }));
  }

  async revokeShare(id: string, orgId: string, actor: S3Actor) {
    const s = await this.prisma.s3ShareLink.findFirst({ where: { id, organizationId: orgId } });
    if (!s) throw new NotFoundException('Link not found');
    if (!isS3Admin(actor) && s.createdById !== actor.sub) throw new ForbiddenException('Only the person who made this link, or an administrator, can revoke it');
    if (!s.revokedAt) await this.prisma.s3ShareLink.update({ where: { id }, data: { revokedAt: new Date() } });
    await this.audit.log({ orgId, userId: actor.sub, action: 'S3_SHARE_REVOKE', resource: 's3-bucket', resourceId: s.bucketId, oldValue: { key: s.objectKey, shareId: id } });
    return { revoked: true };
  }

  /** What a visitor sees before downloading: the file name and whether a password is needed. No token = 404. */
  async shareInfo(token: string) {
    const s = await this.prisma.s3ShareLink.findUnique({ where: { token }, include: { bucket: { select: { name: true, node: { select: { name: true } } } } } });
    if (!s || s.revokedAt || s.expiresAt.getTime() < Date.now()) throw new NotFoundException('This link does not exist or has expired');
    return { fileName: s.objectKey.split('/').pop() || 'file', expiresAt: s.expiresAt, needsPassword: !!s.passwordHash, downloads: s.downloads };
  }

  /** The object behind a link, after the password check; counts the download. */
  async shareDownload(token: string, password?: string | null) {
    const s = await this.prisma.s3ShareLink.findUnique({ where: { token }, include: { bucket: { include: { node: true } } } });
    if (!s || s.revokedAt || s.expiresAt.getTime() < Date.now()) throw new NotFoundException('This link does not exist or has expired');
    if (s.passwordHash) {
      const ok = !!password && (await argon2.verify(s.passwordHash, password).catch(() => false));
      if (!ok) throw new ForbiddenException('Wrong password');
    }
    const obj = await this.engine(s.bucket.node).getObject(s.bucket.name, s.objectKey);
    await this.prisma.s3ShareLink.update({ where: { id: s.id }, data: { downloads: { increment: 1 } } }).catch(() => undefined);
    void this.ops?.recordEgress(s.organizationId, s.bucketId, obj.contentLength ?? 0);
    return { ...obj, fileName: s.objectKey.split('/').pop() || 'file' };
  }

  /**
   * A presigned URL to the node's public endpoint for S3-aware tools (curl, browsers, other systems) that must not
   * go through IronWatch. It only works once the endpoint is reachable from where the URL is used.
   */
  async presign(bucketId: string, orgId: string, key: string, minutes: number, actor: S3Actor) {
    const b = await this.ownBucket(bucketId, orgId);
    const k = this.cleanKey(key);
    await this.assertMay(orgId, actor, b.id, k, 'Read');
    const seconds = Math.min(Math.max(Math.round(minutes) * 60, 60), 7 * 86_400);
    const url = await this.engine(b.node).presignGet(b.node.endpoint, b.name, k, seconds, k.split('/').pop() || undefined);
    return { url, expiresAt: new Date(Date.now() + seconds * 1000), endpoint: b.node.endpoint };
  }

  @Interval(60 * 60_000)
  @Tracked('S3 Workspace: forget share links 30 days after they expired', 'hourly')
  async pruneShares() {
    await this.prisma.s3ShareLink.deleteMany({ where: { expiresAt: { lt: new Date(Date.now() - 30 * 86_400_000) } } });
  }

  /** Overview numbers for the S3 page. */
  async overview(orgId: string) {
    await this.access.assertUnrestricted();
    const [nodes, buckets, keys, usage] = await Promise.all([
      this.prisma.s3Node.count({ where: { organizationId: orgId } }),
      this.prisma.s3Bucket.count({ where: { organizationId: orgId } }),
      this.prisma.s3AccessKey.count({ where: { organizationId: orgId, revokedAt: null } }),
      this.prisma.s3Bucket.aggregate({ where: { organizationId: orgId }, _sum: { sizeBytes: true, objectCount: true } }),
    ]);
    const targets = await this.prisma.s3StorageTarget.findMany({ where: { node: { organizationId: orgId } }, select: { capacityBytes: true, usedBytes: true } });
    const capacity = targets.reduce((n, t) => n + Number(t.capacityBytes ?? 0), 0);
    const used = targets.reduce((n, t) => n + Number(t.usedBytes ?? 0), 0);
    return { nodes, buckets, keys, objectBytes: Number(usage._sum.sizeBytes ?? 0), objects: usage._sum.objectCount ?? 0, capacityBytes: capacity, usedBytes: used };
  }
}
