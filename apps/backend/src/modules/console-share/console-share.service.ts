import { BadGatewayException, BadRequestException, GoneException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { bmcHostOf } from '../../common/utils/bmc-host';
import { Tracked } from '../../common/ops/ops-registry';
import { Interval } from '@nestjs/schedule';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AssetsService } from '../assets/assets.service';
import { CredentialsService } from '../assets/credentials.service';
import { KvmService } from '../kvm/kvm.service';
import { BrowserConsoleService, ConsoleProgress } from '../browser-console/browser-console.service';
import { ClientAccessService } from '../client-access/client-access.service';

/** Console time a customer gets, counted from the first time they open the link. */
export const SHARE_MINUTES = 5;
/** The link must be opened within this many minutes, otherwise it expires unused. */
export const SHARE_OPEN_WITHIN_MINUTES = 30;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const isDell = (a: { vendor?: string | null; assetType?: string | null }) => /dell/i.test(a.vendor ?? '') || a.assetType === 'IDRAC';

/** What the customer's page shows while the console browser signs in and opens the viewer. */
export interface ShareProgress {
  step: ConsoleProgress['step'];
  message: string;
}

/** Customers get plain words: no credential names, no staff set-up steps. */
export function customerProgress(p: ConsoleProgress | null): ShareProgress {
  if (!p) return { step: 'ready', message: 'Connected' };
  switch (p.step) {
    case 'signing-in':
      return { step: p.step, message: 'Signing in to the server…' };
    case 'opening':
      return { step: p.step, message: 'Opening the console…' };
    case 'ready':
      return { step: p.step, message: 'Connected' };
    default:
      return {
        step: 'manual',
        message: p.signedIn
          ? `Signed in, but the console did not open by itself. On the screen, open ${p.hint}.`
          : 'The console could not sign in to this server by itself. Please contact Webyne support.',
      };
  }
}

@Injectable()
export class ConsoleShareService {
  private readonly logger = new Logger(ConsoleShareService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly assets: AssetsService,
    private readonly credentials: CredentialsService,
    private readonly kvm: KvmService,
    private readonly browser: BrowserConsoleService,
    private readonly clientAccess: ClientAccessService,
  ) {}

  /**
   * Can a customer get this server's console? With the BMC's VNC password saved (Dell iDRAC) IronWatch's own VNC
   * console; otherwise the BMC's HTML5 console in a console browser, signed in with the saved Redfish or IPMI login.
   */
  private async way(assetId: string): Promise<'vnc' | 'browser'> {
    const creds = await this.credentials.findByAsset(assetId);
    if (creds.some((c) => c.type === 'VNC')) return 'vnc';
    const login = creds.some((c) => (c.type === 'REDFISH' || c.type === 'IPMI') && c.username);
    if (login && this.browser.status().browsers > 0) return 'browser';
    throw new BadRequestException({
      message: login
        ? "Customers cannot open this server's console yet: its BMC has no VNC, and this IronWatch server has no console browsers set up (CONSOLE_BROWSERS)."
        : "Customers cannot open this server's console yet: save the BMC's login first (Credentials → Redfish or IPMI; Dell iDRAC can also use VNC, port 5901). IronWatch signs in for the customer, who never sees the password.",
      code: 'CONSOLE_NOT_READY',
    });
  }

  /** Creates a console link for a customer; the link itself is returned once and never stored. */
  async create(assetId: string, orgId: string, userId: string, origin: string) {
    const asset = await this.assets.findOne(assetId, orgId);
    if (!bmcHostOf(asset)) throw new BadRequestException('This server has no BMC address');
    await this.way(assetId);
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
    await this.browser.endForShare(id).catch(() => undefined);
    // A BMC login made for this link goes with it
    const logins = await this.prisma.bmcClientAccess.findMany({ where: { createdById: `share:${id}`, status: 'ACTIVE' } }).catch(() => []);
    for (const row of logins) await this.clientAccess.remove(row);
  }

  /**
   * A login inside the BMC for the customer, for when the viewer did not open by itself: they type it into the
   * BMC's login page on the screen. Lives 5 minutes and is removed by itself; the link's end removes it too.
   */
  async login(token: string) {
    const row = await this.byToken(token);
    if (row.status === 'ENDED') throw new GoneException(row.endedReason ?? 'This console link has ended');
    if (row.status !== 'ACTIVE') throw new BadRequestException('Start the console first');
    if (row.asset.suspendedAt) throw new GoneException('This server is suspended; contact your provider');
    let made: { username: string; password: string; expiresAt: Date; minutes: number };
    try {
      made = await this.clientAccess.create(row.assetId, row.organizationId, `share:${row.id}`);
    } catch (err) {
      this.logger.warn(`Console link ${row.id}: BMC login not created: ${err instanceof Error ? err.message : err}`);
      throw new BadGatewayException('The server did not give out a login right now. Please contact Webyne support.');
    }
    await this.prisma.eventLog
      .create({ data: { assetId: row.assetId, source: 'SYSTEM', severity: 'INFO', message: `Temporary BMC login ${made.username} created for a shared console`, details: { shareId: row.id } } })
      .catch(() => undefined);
    return { username: made.username, password: made.password, expiresAt: made.expiresAt, minutes: made.minutes };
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

    const way = await this.way(row.assetId).catch(() => {
      throw new GoneException('This console is not available any more');
    });

    if (row.status === 'PENDING') {
      const now = new Date();
      const endsAt = new Date(now.getTime() + row.minutes * 60_000);
      const started = await this.prisma.consoleShare.updateMany({ where: { id: row.id, status: 'PENDING' }, data: { status: 'ACTIVE', firstOpenedAt: now, endsAt } });
      if (started.count) row = { ...row, status: 'ACTIVE', firstOpenedAt: now, endsAt };
      else row = await this.byToken(token);
    }

    let wsPath: string;
    let progress: ShareProgress;
    if (way === 'vnc') {
      const vnc = (await this.credentials.findByAsset(row.assetId)).find((c) => c.type === 'VNC')!;
      const password = await this.credentials.decryptPassword(vnc.id);
      // One viewer at a time: a second window takes over from the first
      this.kvm.endShare(row.id, 'The console was opened in another window');
      const session = await this.kvm.createSession(row.assetId, row.organizationId, `share:${row.id}`, {
        port: vnc.port ?? 5900,
        vncPassword: password,
        stopAt: row.endsAt!,
        shareId: row.id,
      });
      wsPath = `/kvm/ws?sessionId=${session.id}&token=${session.token}`;
      progress = { step: 'ready', message: 'Connected' };
    } else {
      // The console browser signs in and opens the BMC's viewer; a reopened link gets the same browser back
      const opened = await this.browser.openForShare({ assetId: row.assetId, orgId: row.organizationId, shareId: row.id, endsAt: row.endsAt! });
      wsPath = opened.wsPath;
      progress = customerProgress(opened.progress);
    }
    await this.prisma.consoleShare.update({ where: { id: row.id }, data: { openCount: { increment: 1 }, lastClientIp: clientIp?.slice(0, 64) } });
    await this.prisma.eventLog
      .create({ data: { assetId: row.assetId, source: 'SYSTEM', severity: 'INFO', message: `Shared console opened from ${clientIp ?? 'unknown address'}`, details: { shareId: row.id, way } } })
      .catch(() => undefined);
    return {
      mode: way,
      wsPath,
      endsAt: row.endsAt,
      compat: way === 'vnc' && isDell(row.asset),
      server: row.asset.hostname,
      progress,
    };
  }

  /** How far the console browser got (for links onto BMCs without VNC); VNC links are ready at once. */
  async progress(token: string): Promise<ShareProgress> {
    const row = await this.byToken(token);
    if (row.status === 'ENDED') throw new GoneException(row.endedReason ?? 'This console link has ended');
    return customerProgress(this.browser.progressForShare(row.id));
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
