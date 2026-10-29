import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { promises as fsp } from 'fs';
import * as path from 'path';
import * as tls from 'tls';
import { PrismaService } from '../../prisma/prisma.service';
import { jobRegistry } from '../../common/ops/ops-registry';
import { AgentTunnelService } from '../agents/agent-tunnel.service';
import { NotificationsService } from '../notifications/notifications.service';
import { agentFindings, backupFinding, certFinding, diffFindings, diskFinding, Finding, jobFindings, queueFinding, Stored } from './health-checks';

const STATE_KEY = 'health-watch';
const EVERY_MS = 5 * 60_000;

/** One line of the "IronWatch health" card on Tools. */
export interface HealthLine {
  key: string;
  label: string;
  ok: boolean | null;
  detail: string;
}

/**
 * IronWatch watching itself every 5 minutes: background jobs, the work queue, DC agents, database backups, disk space
 * and the HTTPS certificate. A problem is announced once (alert channels, phones, notification center) and again when
 * it is fixed; the state survives restarts so a deploy does not repeat old notices.
 * It cannot report IronWatch being completely down or the database being gone: that needs a monitor on another server.
 */
@Injectable()
export class HealthWatchService {
  private readonly logger = new Logger(HealthWatchService.name);
  private running = false;
  private last: { at: Date; lines: HealthLine[]; findings: Finding[] } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tunnel: AgentTunnelService,
    private readonly notifications: NotificationsService,
    @InjectQueue('monitoring') private readonly monitoring: Queue,
  ) {}

  @Interval(EVERY_MS)
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.round();
    } catch (err) {
      this.logger.warn(`Self-check failed: ${err instanceof Error ? err.message : err}`);
    } finally {
      this.running = false;
    }
  }

  /** Latest result for the Tools page (runs a round when there is none yet); DC agents limited to the organization. */
  async status(orgId: string) {
    if (!this.last) await this.round(false);
    const lines = this.last!.lines.filter((l) => !l.key.startsWith('agents:') || l.key === `agents:${orgId}`).map((l) => (l.key.startsWith('agents:') ? { ...l, key: 'agents' } : l));
    const problems = this.last!.findings.filter((f) => f.orgId === null || f.orgId === orgId);
    return { checkedAt: this.last!.at, lines, problems };
  }

  async round(notify = true) {
    const now = new Date();
    const uptimeMs = process.uptime() * 1000;
    const lines: HealthLine[] = [];
    const findings: Finding[] = [];
    const add = (f: Finding | null) => f && findings.push(f);

    // Background jobs
    const jobs = [...jobRegistry.values()];
    const jf = jobFindings(jobs, uptimeMs, now);
    findings.push(...jf);
    lines.push({ key: 'jobs', label: 'Background jobs', ok: jf.length === 0, detail: jf.length ? jf.map((f) => f.title).join('; ') : `${jobs.length} jobs, none failing` });

    // Work queue (Redis)
    const assets = await this.prisma.asset.count();
    try {
      const c = await Promise.race([this.monitoring.getJobCounts(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Redis did not answer within 10 s')), 10_000))]);
      const q = queueFinding(c.waiting, assets);
      add(q);
      lines.push({ key: 'queue', label: 'Health-check queue', ok: !q, detail: `${c.waiting} waiting, ${c.active} running, ${c.failed} failed` });
    } catch (err) {
      const q = queueFinding(null, assets, err instanceof Error ? err.message : String(err));
      add(q);
      lines.push({ key: 'queue', label: 'Health-check queue', ok: false, detail: q!.title });
    }

    // DC agents, per organization
    const agents = await this.prisma.agent.findMany({ select: { id: true, organizationId: true, name: true, lastSeenAt: true, _count: { select: { assets: true } } } });
    const withState = agents.map((a) => ({ id: a.id, organizationId: a.organizationId, name: a.name, online: this.tunnel.isOnline(a.id), lastSeenAt: a.lastSeenAt, assets: a._count.assets }));
    const af = agentFindings(withState, uptimeMs, now);
    findings.push(...af);
    for (const org of new Set(withState.map((a) => a.organizationId))) {
      const mine = withState.filter((a) => a.organizationId === org);
      const off = mine.filter((a) => !a.online);
      lines.push({ key: `agents:${org}`, label: 'DC agents', ok: !af.some((f) => f.orgId === org), detail: `${mine.length - off.length} of ${mine.length} connected${off.length ? ` (offline: ${off.map((a) => a.name).join(', ')})` : ''}` });
    }

    // Database backups (the backup folder is mounted read-only into the backend)
    const backupDir = process.env.BACKUP_DIR;
    if (backupDir) {
      const newest = await this.newestBackup(backupDir);
      const maxAge = Number(process.env.BACKUP_MAX_AGE_HOURS) || Number(process.env.BACKUP_INTERVAL_HOURS) + 2 || 26;
      const b = backupFinding(newest, maxAge, now);
      add(b);
      lines.push({ key: 'backup', label: 'Database backup', ok: !b, detail: b ? b.title : `Newest ${newest!.name}, ${Math.round((now.getTime() - newest!.mtime.getTime()) / 3_600_000)} h old, ${(newest!.size / 1e6).toFixed(1)} MB` });
    } else {
      lines.push({ key: 'backup', label: 'Database backup', ok: null, detail: 'Not watched: BACKUP_DIR is not set for the backend' });
    }

    // Disk space of the data and backup folders (the same disk is reported once)
    const dirs = [
      { label: 'IronWatch data', dir: process.env.UPLOAD_DIR || path.resolve('uploads') },
      ...(backupDir ? [{ label: 'backups', dir: backupDir }] : []),
    ];
    const seen = new Set<string>();
    for (const d of dirs) {
      const s = await fsp.statfs(d.dir).catch(() => null);
      if (!s) continue;
      const total = s.blocks * s.bsize;
      const free = s.bavail * s.bsize;
      const sig = `${total}:${s.blocks}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      const f = diskFinding(d.label, { free, total });
      add(f);
      lines.push({ key: `disk:${d.label}`, label: `Disk (${d.label})`, ok: !f, detail: `${(free / 1e9).toFixed(1)} GB free of ${(total / 1e9).toFixed(0)} GB (${((free / total) * 100).toFixed(0)} %)` });
    }

    // HTTPS certificate of the address people use
    const cert = await this.certificate();
    if (cert) {
      const f = certFinding(cert.validTo, cert.host, now);
      add(f);
      lines.push({ key: 'certificate', label: 'HTTPS certificate', ok: !f, detail: `${cert.host}: valid until ${cert.validTo.toISOString().slice(0, 10)}${cert.selfSigned ? ' (self-signed)' : ''}` });
    }

    this.last = { at: now, lines, findings };
    if (notify) await this.announce(findings, now);
    return this.last;
  }

  private async newestBackup(dir: string) {
    const names = (await fsp.readdir(dir).catch(() => [] as string[])).filter((n) => /^nexusbmc-.*\.dump$/.test(n));
    let best: { mtime: Date; size: number; name: string } | null = null;
    for (const name of names) {
      const st = await fsp.stat(path.join(dir, name)).catch(() => null);
      if (st && (!best || st.mtime > best.mtime)) best = { mtime: st.mtime, size: st.size, name };
    }
    return best;
  }

  private certificate(): Promise<{ host: string; validTo: Date; selfSigned: boolean } | null> {
    let url: URL;
    try {
      url = new URL(process.env.HEALTH_TLS_URL || process.env.APP_URL || '');
    } catch {
      return Promise.resolve(null);
    }
    if (url.protocol !== 'https:') return Promise.resolve(null);
    const host = url.hostname;
    return new Promise((resolve) => {
      const sock = tls.connect({ host, port: Number(url.port) || 443, servername: /^[\d.]+$/.test(host) ? undefined : host, rejectUnauthorized: false, timeout: 5000 }, () => {
        const c = sock.getPeerCertificate();
        sock.end();
        resolve(c?.valid_to ? { host: url.host, validTo: new Date(c.valid_to), selfSigned: !sock.authorized && JSON.stringify(c.issuer) === JSON.stringify(c.subject) } : null);
      });
      sock.on('error', () => resolve(null));
      sock.on('timeout', () => {
        sock.destroy();
        resolve(null);
      });
    });
  }

  /** New and fixed problems to the alert channels, phones and notification center. */
  private async announce(findings: Finding[], now: Date) {
    const row = await this.prisma.appKey.findUnique({ where: { name: STATE_KEY } });
    const prev = row ? (JSON.parse(row.value) as Record<string, Stored>) : {};
    const { opened, resolved, next } = diffFindings(prev, findings, now);
    await this.prisma.appKey.upsert({ where: { name: STATE_KEY }, create: { name: STATE_KEY, value: JSON.stringify(next) }, update: { value: JSON.stringify(next) } });
    if (!opened.length && !resolved.length) return;

    // IronWatch-wide problems go to organizations that have a super admin (all organizations when nobody is one)
    let systemOrgs: string[] | null = null;
    const orgsFor = async (orgId: string | null) => {
      if (orgId) return [orgId];
      systemOrgs ??= (await this.prisma.organization.findMany({ where: { members: { some: { isActive: true, user: { isSuperAdmin: true, isActive: true } } } }, select: { id: true } })).map((o) => o.id);
      if (!systemOrgs.length) systemOrgs = (await this.prisma.organization.findMany({ select: { id: true } })).map((o) => o.id);
      return systemOrgs;
    };
    for (const f of opened) {
      this.logger.warn(`Self-check: ${f.title}`);
      for (const org of await orgsFor(f.orgId)) {
        await this.notifications.notifyOrganization(org, { title: f.title, message: f.detail, severity: f.severity, ruleName: 'IronWatch self-check', link: f.link ?? '/tools', timestamp: now }).catch(() => 0);
      }
    }
    for (const r of resolved) {
      this.logger.log(`Self-check fixed: ${r.title}`);
      for (const org of await orgsFor(r.orgId)) {
        await this.notifications
          .notifyOrganization(org, { title: `Fixed: ${r.title}`, message: `This is no longer a problem (it started ${new Date(r.since).toLocaleString('en-IN', { timeZone: process.env.TZ || 'Asia/Kolkata' })}).`, severity: 'INFO', ruleName: 'IronWatch self-check', link: '/tools', timestamp: now })
          .catch(() => 0);
      }
    }
  }
}
