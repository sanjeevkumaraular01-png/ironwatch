import { BadRequestException, GoneException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Tracked } from '../../common/ops/ops-registry';
import { Interval } from '@nestjs/schedule';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AssetsService } from '../assets/assets.service';
import { CredentialsService } from '../assets/credentials.service';
import { KvmService } from '../kvm/kvm.service';

/** Console time a customer gets, counted from the first time they open the link. */
export const SHARE_MINUTES = 5;
/** The link must be opened within this many minutes, otherwise it expires unused. */
export const SHARE_OPEN_WITHIN_MINUTES = 30;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const isDell = (a: { vendor?: string | null; assetType?: string | null }) => /dell/i.test(a.vendor ?? '') || a.assetType === 'IDRAC';

@Injectable()
export class ConsoleShareService {
  private readonly logger = new Logger(ConsoleShareService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: AssetsService,
    private readonly credentials: CredentialsService,
    private readonly kvm: KvmService,
  ) {}

  /** Creates a console link for a customer; the link itself is returned once and never stored. */
  async create(assetId: string, orgId: string, userId: string, origin: string) {
    const asset = await this.assets.findOne(assetId, orgId);
    if (!(asset.ipmiAddress || asset.ipAddress)) throw new BadRequestException('This server has no BMC address');
    const vnc = (await this.credentials.findByAsset(assetId)).find((c) => c.type === 'VNC');
    if (!vnc) {
      throw new BadRequestException({
        message: "Customers cannot open this server's console yet: it needs the BMC's VNC password saved (Credentials → VNC, Dell iDRAC port 5901). BMCs without VNC (Supermicro, Gigabyte, HPE, Lenovo) get the customer console in a later update; staff can use the Console on the server's page now.",
        code: 'CONSOLE_NOT_READY',
      });
    }
    const token = randomBytes(24).toString('base64url');
    const row = await this.prisma.consoleShare.create({
      data: {
        organizationId: orgId,
        assetId,
        createdById: userId,
        tokenHash: hash(token),
        openBy: new Date(Date.now() + SHARE_OPEN_WITHIN_MINUTES * 60_000),
        minutes: SHARE_MINUTES,
      },
    });
    this.logger.log(`Console link ${row.id} created for ${asset.hostname ?? assetId}`);
    return { id: row.id, url: `${origin}/c/${token}`, openBy: row.openBy, minutes: row.minutes };
  }

  list(assetId: string, orgId: string) {
    return this.assets.findOne(assetId, orgId).then(() =>
      this.prisma.consoleShare.findMany({
        where: { assetId, organizationId: orgId },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: { id: true, status: true, minutes: true, openBy: true, firstOpenedAt: true, endsAt: true, endedReason: true, openCount: true, lastClientIp: true, createdAt: true },
      }),
    );
  }

  async revoke(assetId: string, shareId: string, orgId: string) {
    const row = await this.prisma.consoleShare.findFirst({ where: { id: shareId, assetId, organizationId: orgId } });
    if (!row) throw new NotFoundException('Console link not found');
    await this.end(row.id, 'Ended by an administrator');
    return { ended: true };
  }

  /** Ends every open or unused link of a server (suspension, termination, change of customer). */
  async endForAsset(assetId: string, reason: string) {
    const rows = await this.prisma.consoleShare.findMany({ where: { assetId, status: { not: 'ENDED' } }, select: { id: true } });
    for (const r of rows) await this.end(r.id, reason);
    return rows.length;
  }

  private async end(id: string, reason: string) {
    await this.prisma.consoleShare.updateMany({ where: { id, status: { not: 'ENDED' } }, data: { status: 'ENDED', endedReason: reason } });
    this.kvm.endShare(id, reason);
  }

  /** Looks a link up and brings its status up to date (expired unopened, or time used up). */
  private async byToken(token: string) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) throw new NotFoundException('This console link is not valid');
    const row = await this.prisma.consoleShare.findUnique({ where: { tokenHash: hash(token) }, include: { asset: { select: { hostname: true, vendor: true, assetType: true, suspendedAt: true } } } });
    if (!row) throw new NotFoundException('This console link is not valid');
    const now = new Date();
    if (row.status === 'PENDING' && row.openBy < now) {
      await this.end(row.id, 'The link was not opened in time');
      return { ...row, status: 'ENDED', endedReason: 'The link was not opened in time' };
    }
    if (row.status === 'ACTIVE' && row.endsAt && row.endsAt < now) {
      await this.end(row.id, 'The console time is up');
      return { ...row, status: 'ENDED', endedReason: 'The console time is up' };
    }
    return row;
  }

  /** What the customer's page shows before connecting. */
  async info(token: string) {
    const row = await this.byToken(token);
    return {
      server: row.asset.hostname,
      status: row.status,
      minutes: row.minutes,
      openBy: row.openBy,
      endsAt: row.endsAt,
      endedReason: row.endedReason,
      compat: isDell(row.asset),
    };
  }

  /** Opens the console for the customer: starts the clock on first use and returns the WebSocket path. */
  async connect(token: string, clientIp?: string) {
    let row = await this.byToken(token);
    if (row.status === 'ENDED') throw new GoneException(row.endedReason ?? 'This console link has ended');
    if (row.asset.suspendedAt) throw new GoneException('This server is suspended; contact your provider');

    const vnc = (await this.credentials.findByAsset(row.assetId)).find((c) => c.type === 'VNC');
    if (!vnc) throw new GoneException('This console is not available any more');
    const password = await this.credentials.decryptPassword(vnc.id);

    if (row.status === 'PENDING') {
      const now = new Date();
      const endsAt = new Date(now.getTime() + row.minutes * 60_000);
      const started = await this.prisma.consoleShare.updateMany({ where: { id: row.id, status: 'PENDING' }, data: { status: 'ACTIVE', firstOpenedAt: now, endsAt } });
      if (started.count) row = { ...row, status: 'ACTIVE', firstOpenedAt: now, endsAt };
      else row = await this.byToken(token);
    }

    // One viewer at a time: a second window takes over from the first
    this.kvm.endShare(row.id, 'The console was opened in another window');
    const session = await this.kvm.createSession(row.assetId, row.organizationId, `share:${row.id}`, {
      port: vnc.port ?? 5900,
      vncPassword: password,
      stopAt: row.endsAt!,
      shareId: row.id,
    });
    await this.prisma.consoleShare.update({ where: { id: row.id }, data: { openCount: { increment: 1 }, lastClientIp: clientIp?.slice(0, 64) } });
    await this.prisma.eventLog
      .create({ data: { assetId: row.assetId, source: 'SYSTEM', severity: 'INFO', message: `Shared console opened from ${clientIp ?? 'unknown address'}`, details: { shareId: row.id } } })
      .catch(() => undefined);
    return {
      wsPath: `/kvm/ws?sessionId=${session.id}&token=${session.token}`,
      endsAt: row.endsAt,
      compat: isDell(row.asset),
      server: row.asset.hostname,
    };
  }

  /** Every 30 s: end links whose time is up or that were never opened. */
  @Interval(30_000)
  @Tracked('Console links: end expired', 'every 30 s')
  async sweep() {
    const now = new Date();
    const due = await this.prisma.consoleShare
      .findMany({
        where: { OR: [{ status: 'ACTIVE', endsAt: { lt: now } }, { status: 'PENDING', openBy: { lt: now } }] },
        select: { id: true, status: true },
        take: 100,
      })
      .catch(() => []);
    for (const s of due) await this.end(s.id, s.status === 'ACTIVE' ? 'The console time is up' : 'The link was not opened in time').catch(() => undefined);
  }
}
