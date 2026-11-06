import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { EncryptionUtil } from '../../common/utils/encryption.util';
import { AgentTunnelService } from '../agents/agent-tunnel.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { isS3Admin, S3Actor } from './s3-access';
import { DataDir, dataDirProblems, ENGINE_PORTS, ENGINE_RELEASE, Preflight, preflightBlockers, preflightProblems, s3ConfigFor } from './s3-install';
import { S3Service } from './s3.service';
import { SeaweedEngine } from './seaweed';

export interface InstallInput {
  agentId: string;
  name: string;
  dataDirs: DataDir[];
  /** What S3 clients will be told once the endpoint is exposed; until then the engine is reachable through IronWatch only */
  endpoint?: string | null;
}

type LogLine = { at: string; step: string; message: string; level?: 'info' | 'error' };

/**
 * Turns a VPS with a DC agent (STORAGE_NODE=1) into a storage node: preflight through the agent, then the agent
 * downloads the pinned engine release, checks its hash, writes the identity IronWatch generated and starts it;
 * IronWatch reaches the engine through the agent's tunnel, runs a smoke test and registers the node.
 */
@Injectable()
export class S3InstallService {
  private readonly logger = new Logger(S3InstallService.name);
  private readonly encKey: string;

  /** How the engine client for the smoke test is made; tests replace it with a fake */
  engineFactory: (n: ConstructorParameters<typeof SeaweedEngine>[0], transport?: ConstructorParameters<typeof SeaweedEngine>[1]) => SeaweedEngine = (n, t) => new SeaweedEngine(n, t);

  /** The install in progress (tests await it) */
  running: Promise<void> = Promise.resolve();
  /** How long IronWatch waits for a freshly started engine to answer through the tunnel (tests shorten it) */
  connectAttempts = 30;
  connectDelayMs = 2000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tunnel: AgentTunnelService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly s3: S3Service,
    config: ConfigService,
  ) {
    this.encKey = config.get<string>('ENCRYPTION_KEY') ?? '';
  }

  private assertAdmin(actor: S3Actor) {
    if (!isS3Admin(actor)) throw new ForbiddenException('Only an owner or administrator installs storage nodes');
  }

  private async ownAgent(orgId: string, agentId: string) {
    const a = await this.prisma.agent.findFirst({ where: { id: agentId, organizationId: orgId }, select: { id: true, name: true, hostname: true, remoteIp: true, version: true } });
    if (!a) throw new NotFoundException('DC agent not found');
    if (!this.tunnel.isOnline(a.id)) throw new BadRequestException(`DC agent "${a.name}" is offline`);
    if (!this.tunnel.agentStorage(a.id)) throw new BadRequestException(`DC agent "${a.name}" is not a storage node: start it with STORAGE_NODE=1 (agent 1.4 or newer)`);
    return a;
  }

  /** What the machine behind an agent looks like, and whether the engine can go there. */
  async preflight(orgId: string, agentId: string, actor: S3Actor) {
    this.assertAdmin(actor);
    const agent = await this.ownAgent(orgId, agentId);
    const p = (await this.tunnel.storageRequest(agentId, 'preflight', {}, 20_000)) as Preflight;
    return { agent, preflight: p, blockers: preflightBlockers(p), warnings: preflightProblems(p).filter((w) => !preflightBlockers(p).includes(w)), release: ENGINE_RELEASE };
  }

  /** Starts the install; the node row carries the progress (installState, installLog) and the page polls it. */
  async install(orgId: string, dto: InstallInput, actor: S3Actor) {
    this.assertAdmin(actor);
    const agent = await this.ownAgent(orgId, dto.agentId);
    const p = (await this.tunnel.storageRequest(dto.agentId, 'preflight', {}, 20_000)) as Preflight;
    const blockers = preflightBlockers(p);
    if (blockers.length) throw new BadRequestException(blockers.join('; '));
    const dirProblems = dataDirProblems(p.mounts, dto.dataDirs);
    if (dirProblems.length) throw new BadRequestException(dirProblems.join('; '));
    const existing = await this.prisma.s3Node.findFirst({ where: { organizationId: orgId, agentId: dto.agentId } });
    if (existing && existing.installState === 'INSTALLING') throw new ConflictException(`An install is already running on ${agent.name}`);

    // The engine's admin identity is made here, kept encrypted, and written to the machine by the agent only
    const accessKey = `iw${EncryptionUtil.generateToken(8)}`;
    const secretKey = EncryptionUtil.generateToken(24);
    const urls = { s3Url: `http://127.0.0.1:${ENGINE_PORTS.s3}`, iamUrl: `http://127.0.0.1:${ENGINE_PORTS.iam}`, filerUrl: `http://127.0.0.1:${ENGINE_PORTS.filer}`, masterUrl: `http://127.0.0.1:${ENGINE_PORTS.master}` };
    const node = existing
      ? await this.prisma.s3Node.update({
          where: { id: existing.id },
          data: { name: dto.name.trim() || existing.name, ...urls, adminAccessKey: accessKey, adminSecretKey: EncryptionUtil.encrypt(secretKey, this.encKey), state: 'UNKNOWN', installState: 'INSTALLING', installLog: [], dataDirs: dto.dataDirs as never, engineVersion: null, lastError: null },
        })
      : await this.prisma.s3Node.create({
          data: {
            organizationId: orgId,
            name: dto.name.trim() || `${agent.name} storage`,
            endpoint: dto.endpoint?.trim() || `http://${agent.remoteIp ?? agent.hostname ?? 'this-vps'}:${ENGINE_PORTS.s3}`,
            ...urls,
            adminAccessKey: accessKey,
            adminSecretKey: EncryptionUtil.encrypt(secretKey, this.encKey),
            agentId: dto.agentId,
            state: 'UNKNOWN',
            installState: 'INSTALLING',
            installLog: [],
            dataDirs: dto.dataDirs as never,
          },
        });
    await this.audit.log({ orgId, userId: actor.sub, action: 'S3_NODE_INSTALL', resource: 's3-node', resourceId: node.id, newValue: { agent: agent.name, dataDirs: dto.dataDirs, version: ENGINE_RELEASE.version } });
    this.running = this.run(node.id, dto.agentId, secretKey).catch((err) => this.logger.error(`Install on ${agent.name}: ${err instanceof Error ? err.message : err}`));
    return { nodeId: node.id };
  }

  /** Log lines are appended one after another (progress arrives while other steps write), never interleaved */
  private logChain: Promise<void> = Promise.resolve();

  private log(nodeId: string, step: string, message: string, level: 'info' | 'error' = 'info'): Promise<void> {
    this.logChain = this.logChain
      .then(async () => {
        const n = await this.prisma.s3Node.findUnique({ where: { id: nodeId }, select: { installLog: true } });
        const lines = (Array.isArray(n?.installLog) ? (n!.installLog as LogLine[]) : []).slice(-200);
        lines.push({ at: new Date().toISOString(), step, message, level });
        await this.prisma.s3Node.update({ where: { id: nodeId }, data: { installLog: lines as never } });
        this.logger.log(`Install ${nodeId}: ${step}: ${message}`);
      })
      .catch((err) => this.logger.warn(`Install log not written: ${err instanceof Error ? err.message : err}`));
    return this.logChain;
  }

  /** The install itself: agent steps with progress, then reachability, smoke test and the first read of the node. */
  private async run(nodeId: string, agentId: string, secretKey: string) {
    const node = await this.prisma.s3Node.findUniqueOrThrow({ where: { id: nodeId } });
    const dataDirs = (Array.isArray(node.dataDirs) ? node.dataDirs : []) as unknown as DataDir[];
    try {
      const result = (await this.tunnel.storageRequest(
        agentId,
        'install',
        { version: ENGINE_RELEASE.version, url: ENGINE_RELEASE.url, sha256: ENGINE_RELEASE.sha256, dataDirs, s3Config: s3ConfigFor(node.adminAccessKey, secretKey) },
        15 * 60_000,
        (step, message) => void this.log(nodeId, step, message),
      )) as { version: string; supervisor: string; dataDirs: DataDir[] };
      await this.log(nodeId, 'engine', `SeaweedFS ${result.version} running (${result.supervisor === 'systemd' ? 'systemd unit ironwatch-seaweed' : 'as a child of the agent'})`);

      const engine = this.engineFactory({ s3Url: node.s3Url, iamUrl: node.iamUrl, filerUrl: node.filerUrl, masterUrl: node.masterUrl, accessKey: node.adminAccessKey, secretKey }, { httpAgent: this.tunnel.httpAgentFor(agentId) });
      await this.log(nodeId, 'connect', 'reaching the engine through the DC agent');
      let last = '';
      let ok = false;
      for (let i = 0; i < this.connectAttempts && !ok; i++) {
        try {
          await engine.listBuckets();
          ok = true;
        } catch (err) {
          last = err instanceof Error ? err.message : String(err);
          await new Promise((r) => setTimeout(r, this.connectDelayMs));
        }
      }
      if (!ok) throw new Error(`the engine does not answer through the agent: ${last}`);

      const bucket = `ironwatch-smoke-${EncryptionUtil.generateToken(3)}`;
      await this.log(nodeId, 'smoke', `write, read and delete a test object in bucket ${bucket}`);
      const payload = Buffer.from(`ironwatch smoke test ${new Date().toISOString()}`);
      await engine.createBucket(bucket);
      await engine.putObject(bucket, 'smoke.txt', payload, 'text/plain');
      const got = await engine.getObject(bucket, 'smoke.txt');
      const chunks: Buffer[] = [];
      for await (const c of got.body) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      if (!Buffer.concat(chunks).equals(payload)) throw new Error('the smoke test read back different bytes');
      await engine.deleteBucket(bucket, true);

      await this.prisma.s3Node.update({ where: { id: nodeId }, data: { installState: 'READY', state: 'ONLINE', lastSeenAt: new Date(), engineVersion: result.version } });
      await this.log(nodeId, 'done', 'the node is ready; disks and buckets are read now');
      await this.s3.refreshNode(nodeId).catch(() => undefined);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.log(nodeId, 'failed', message, 'error');
      await this.prisma.s3Node.update({ where: { id: nodeId }, data: { installState: 'FAILED', state: 'OFFLINE', lastError: message } });
      await this.notifications
        .notifyOrganization(node.organizationId, { title: `Storage node install on ${node.name} failed`, message, severity: 'WARNING', ruleName: 'S3 Workspace', link: '/s3', timestamp: new Date() })
        .catch(() => undefined);
    }
  }

  /** The agent's view of an installed engine (version, supervisor, running). */
  async status(orgId: string, nodeId: string, actor: S3Actor) {
    this.assertAdmin(actor);
    const n = await this.prisma.s3Node.findFirst({ where: { id: nodeId, organizationId: orgId }, select: { agentId: true, name: true } });
    if (!n) throw new NotFoundException('Storage node not found');
    if (!n.agentId) throw new BadRequestException('This node was registered by hand, not installed through an agent');
    await this.ownAgent(orgId, n.agentId);
    return this.tunnel.storageRequest(n.agentId, 'status', {}, 20_000);
  }
}
