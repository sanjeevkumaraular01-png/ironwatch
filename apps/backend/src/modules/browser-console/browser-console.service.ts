import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import * as dns from 'dns/promises';
import * as http from 'http';
import * as net from 'net';
import type { Duplex } from 'stream';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access/access.service';
import { AgentTunnelService } from '../agents/agent-tunnel.service';
import { KvmService } from '../kvm/kvm.service';
import { CredentialsService } from '../assets/credentials.service';
import { CdpBrowser } from './cdp';
import { FEATURE_DEFAULTS } from '../organizations/organizations.service';

/** Ports a console browser may open on its BMC: web UI, HTML5 console / virtual media ports of the common vendors. */
export const BMC_PORTS = new Set([80, 443, 5900, 5901, 5902, 5120, 5123, 5124, 5127, 7578, 7582, 8443, 17988, 17990]);
const SESSION_MINUTES = Number(process.env.CONSOLE_SESSION_MINUTES || 30);
/** A browser whose viewer closed is wiped after this long, unless someone reconnects. */
const IDLE_RELEASE_MS = 90_000;

/**
 * Runs inside the BMC's login page: finds the visible password field (also in same-site frames), fills the user
 * name field before it and the password, and submits. Works on the common BMC login pages without vendor code.
 */
const FILL_LOGIN = `function (user, pass) {
  const visible = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
  const docs = [document];
  for (const f of document.querySelectorAll('iframe,frame')) { try { if (f.contentDocument) docs.push(f.contentDocument); } catch (e) {} }
  for (const doc of docs) {
    const pw = [...doc.querySelectorAll('input[type=password]')].find(visible);
    if (!pw) continue;
    if (pw.dataset.ironwatch === 'filled') return 'filled';
    const fields = [...doc.querySelectorAll('input')].filter((e) => visible(e) && /^(text|email|)$/.test(e.type));
    const name = fields.filter((e) => e.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING).pop() || fields[0];
    const set = (el, v) => {
      const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value');
      d.set.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    if (name) set(name, user);
    set(pw, pass);
    pw.dataset.ironwatch = 'filled';
    const scope = pw.form || doc;
    const btn = [...scope.querySelectorAll('button,input[type=submit],input[type=button],a')].find((b) => visible(b) && /log ?in|sign ?in|submit|ok/i.test((b.innerText || b.value || b.id || b.className || '') + ''));
    setTimeout(() => {
      if (btn) btn.click();
      else if (pw.form) pw.form.requestSubmit ? pw.form.requestSubmit() : pw.form.submit();
      else pw.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
    }, 300);
    return 'filled';
  }
  return 'no-form';
}`;

interface Slot {
  name: string;
  ip: string | null;
  session: {
    kvmSessionId: string;
    assetId: string;
    orgId: string;
    userId: string;
    bmcHost: string;
    agentId: string | null;
    endsAt: Date;
    viewers: number;
    idleTimer?: NodeJS.Timeout;
  } | null;
}

/**
 * Universal BMC console: the BMC's own web console (any vendor) in one of IronWatch's browser containers, whose
 * screen is streamed to the person over VNC. Each browser can reach only its session's BMC, through the console
 * proxy here and the server's DC agent, and is wiped when the session ends.
 */
@Injectable()
export class BrowserConsoleService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BrowserConsoleService.name);
  private readonly slots: Slot[] = (process.env.CONSOLE_BROWSERS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((name) => ({ name, ip: null, session: null }));
  private proxies: http.Server[] = [];
  private sweeper?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly tunnel: AgentTunnelService,
    private readonly kvm: KvmService,
    private readonly credentials: CredentialsService,
  ) {}

  onModuleInit() {
    if (!this.slots.length) return;
    // One proxy port per browser (CONSOLE_PROXY_PORT + 1, + 2, …): the port tells which browser is asking
    const base = Number(process.env.CONSOLE_PROXY_PORT || 4090);
    this.slots.forEach((slot, i) => {
      const server = http.createServer((req, res) => void this.forwardHttp(slot, req, res));
      server.on('connect', (req, socket, head) => void this.tunnelConnect(slot, req, socket, head));
      server.listen(base + i + 1, '0.0.0.0');
      this.proxies.push(server);
    });
    this.logger.log(`Console proxies on :${base + 1}-${base + this.slots.length} for ${this.slots.length} browser(s)`);
    this.kvm.events.on('closed', (id: string) => this.viewerLeft(id));
    this.sweeper = setInterval(() => {
      for (const s of this.slots) if (s.session && s.session.endsAt.getTime() < Date.now()) void this.release(s, 'time is up');
    }, 15_000);
    this.sweeper.unref();
  }

  onModuleDestroy() {
    for (const p of this.proxies) p.close();
    if (this.sweeper) clearInterval(this.sweeper);
  }

  private async ipOf(slot: Slot) {
    slot.ip = net.isIP(slot.name) ? slot.name : (await dns.lookup(slot.name)).address;
    return slot.ip;
  }

  status() {
    return { browsers: this.slots.length, free: this.slots.filter((s) => !s.session).length, minutes: SESSION_MINUTES };
  }

  /** Opens the server's BMC web page in a free browser and returns the viewer connection. */
  async open(assetId: string, orgId: string, userId: string) {
    if (!this.slots.length) throw new ServiceUnavailableException('The universal console is not set up on this IronWatch server');
    // Switch in Settings → Features
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } });
    const features = ((org?.settings as { features?: Record<string, boolean> } | null)?.features ?? {}) as Record<string, boolean>;
    if (!(features.universalConsole ?? FEATURE_DEFAULTS.universalConsole)) {
      throw new ForbiddenException('The universal console is turned off for this organization. Switch it on under Settings → Features.');
    }
    const asset = await this.prisma.asset.findFirst({
      where: { id: assetId, organizationId: orgId },
      select: { id: true, hostname: true, ipmiAddress: true, agentId: true, customerId: true, datacenter: true, rack: true, tags: true, suspendedAt: true },
    });
    if (!asset) throw new NotFoundException('Asset not found');
    await this.access.assertCan(asset, 'kvm');
    const bmcHost = asset.ipmiAddress?.trim();
    if (!bmcHost) throw new BadRequestException('Set the BMC address of this server first');
    if (asset.agentId && !this.tunnel.isOnline(asset.agentId)) throw new ServiceUnavailableException('The DC agent for this server is offline');

    // The same person reopening the same server gets their browser back
    const mine = this.slots.find((s) => s.session?.assetId === assetId && s.session.userId === userId);
    const slot = mine ?? this.slots.find((s) => !s.session);
    if (!slot) throw new ServiceUnavailableException(`All ${this.slots.length} console browsers are in use. Try again in a few minutes.`);

    const ip = await this.ipOf(slot);
    const browser = new CdpBrowser(ip);
    let up = false;
    for (let i = 0; i < 20 && !up; i++) {
      up = await browser.alive();
      if (!up) await new Promise((r) => setTimeout(r, 500));
    }
    if (!up) throw new ServiceUnavailableException('The console browser is not running');

    if (mine?.session) {
      this.kvm.terminateSession(mine.session.kvmSessionId).catch(() => undefined);
    } else {
      await this.wipe(browser);
    }
    const endsAt = mine?.session?.endsAt ?? new Date(Date.now() + SESSION_MINUTES * 60_000);
    const kvmSession = this.kvm.createLocalSession({ assetId, orgId, userId, host: ip, port: 5900, stopAt: endsAt });
    slot.session = { kvmSessionId: kvmSession.id, assetId, orgId, userId, bmcHost, agentId: asset.agentId, endsAt, viewers: 0 };
    let autoSignIn = false;
    if (!mine) {
      await this.navigate(browser, `https://${bmcHost}/`);
      autoSignIn = await this.startAutoSignIn(browser, asset, slot);
    }
    this.logger.log(`Universal console for ${asset.hostname ?? assetId} in ${slot.name} by user ${userId}`);
    return { sessionId: kvmSession.id, wsPath: `/kvm/ws?sessionId=${kvmSession.id}&token=${kvmSession.token}`, endsAt, server: asset.hostname, bmc: bmcHost, autoSignIn };
  }

  /** Ends a session (the person pressed End); only its owner or an unrestricted user. */
  async end(kvmSessionId: string, userId: string) {
    const slot = this.slots.find((s) => s.session?.kvmSessionId === kvmSessionId);
    if (!slot?.session) return { ok: true };
    if (slot.session.userId !== userId) await this.access.assertUnrestricted();
    await this.release(slot, 'ended');
    return { ok: true };
  }

  private viewerLeft(kvmSessionId: string) {
    const slot = this.slots.find((s) => s.session?.kvmSessionId === kvmSessionId);
    if (!slot?.session) return;
    const session = slot.session;
    if (session.idleTimer) clearTimeout(session.idleTimer);
    session.idleTimer = setTimeout(() => {
      if (slot.session === session) void this.release(slot, 'viewer closed');
    }, IDLE_RELEASE_MS);
    session.idleTimer.unref?.();
  }

  private async release(slot: Slot, why: string) {
    const s = slot.session;
    if (!s) return;
    slot.session = null;
    if (s.idleTimer) clearTimeout(s.idleTimer);
    await this.kvm.terminateSession(s.kvmSessionId).catch(() => undefined);
    if (slot.ip) await this.wipe(new CdpBrowser(slot.ip)).catch((e) => this.logger.warn(`Could not wipe ${slot.name}: ${e instanceof Error ? e.message : e}`));
    this.logger.log(`Universal console in ${slot.name} closed (${why})`);
  }

  /**
   * Back to an empty browser: Chromium is closed and the container starts it again with a brand-new profile
   * (no cookies, cache, saved logins or open BMC pages from the session before).
   */
  private async wipe(browser: CdpBrowser) {
    await browser.browserCommand('Browser.close').catch(() => undefined);
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (await browser.alive()) {
        const t = await browser.targets().catch(() => []);
        if (t.some((x) => x.type === 'page')) return;
      }
    }
    throw new ServiceUnavailableException('The console browser did not restart');
  }

  /**
   * Signs in to the BMC's login page with the login saved for this server, inside the console browser: the
   * password never reaches the person's screen or computer. Only for people who may manage the server (the
   * BMC web page gives full control); others sign in themselves. Runs in the background for up to 30 s.
   */
  private async startAutoSignIn(browser: CdpBrowser, asset: { id: string; customerId: string | null; datacenter: string | null; rack: string | null; tags: string[]; suspendedAt: Date | null }, slot: Slot) {
    try {
      await this.access.assertCan(asset, 'manage');
    } catch {
      return false;
    }
    const creds = await this.credentials.findByAsset(asset.id);
    const cred = creds.find((c) => c.type === 'REDFISH' && c.username) ?? creds.find((c) => c.type === 'IPMI' && c.username);
    if (!cred?.username) return false;
    const session = slot.session;
    void (async () => {
      const password = await this.credentials.decryptPassword(cred.id);
      const script = `(${FILL_LOGIN})(${JSON.stringify(cred.username)}, ${JSON.stringify(password)})`;
      for (let i = 0; i < 30 && slot.session === session; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        const page = (await browser.targets().catch(() => [])).find((t) => t.type === 'page');
        if (!page) continue;
        const res = (await browser.pageCommand(page, 'Runtime.evaluate', { expression: script, returnByValue: true }).catch(() => null)) as { result?: { value?: string } } | null;
        if (res?.result?.value === 'filled') {
          this.logger.log(`Universal console: signed in to the BMC of ${asset.id} with its saved login`);
          return;
        }
      }
    })().catch(() => undefined);
    return true;
  }

  private async navigate(browser: CdpBrowser, url: string) {
    const page = (await browser.targets()).find((t) => t.type === 'page');
    if (!page) throw new ServiceUnavailableException('The console browser has no window');
    await browser.pageCommand(page, 'Page.navigate', { url });
  }

  // ── Console proxy: each browser reaches only its own session's BMC ─────────────

  private allowed(slot: Slot | undefined, host: string, port: number) {
    return !!slot?.session && host.toLowerCase() === slot.session.bmcHost.toLowerCase() && BMC_PORTS.has(port);
  }

  private async tunnelConnect(slot: Slot, req: http.IncomingMessage, socket: Duplex, head: Buffer) {
    const [host, portText] = (req.url ?? '').split(':');
    const port = Number(portText || 443);
    if (!this.allowed(slot, host, port)) {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    try {
      const upstream = await this.tunnel.connect(slot.session!.agentId, host, port);
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
      upstream.on('error', () => socket.destroy());
      socket.on('error', () => upstream.destroy());
    } catch {
      socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    }
  }

  /** Plain http:// pages (some BMCs start there before redirecting to https). */
  private async forwardHttp(slot: Slot, req: http.IncomingMessage, res: http.ServerResponse) {
    let target: URL;
    try {
      target = new URL(req.url ?? '');
    } catch {
      res.writeHead(400).end();
      return;
    }
    const port = Number(target.port || 80);
    if (target.protocol !== 'http:' || !this.allowed(slot, target.hostname, port)) {
      res.writeHead(403).end('IronWatch console: only this server\'s BMC can be opened here');
      return;
    }
    try {
      const upstream = await this.tunnel.connect(slot.session!.agentId, target.hostname, port);
      const headers = { ...req.headers };
      delete headers['proxy-connection'];
      const out = http.request({ method: req.method, path: target.pathname + target.search, headers, createConnection: () => upstream as net.Socket }, (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      });
      out.on('error', () => res.writeHead(502).end());
      req.pipe(out);
    } catch {
      res.writeHead(502).end();
    }
  }
}
