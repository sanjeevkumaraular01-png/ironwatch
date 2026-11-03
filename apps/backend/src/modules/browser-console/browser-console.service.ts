import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { bmcHostOf } from '../../common/utils/bmc-host';
import * as dns from 'dns/promises';
import * as http from 'http';
import * as net from 'net';
import type { Duplex } from 'stream';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access/access.service';
import { AgentTunnelService } from '../agents/agent-tunnel.service';
import { KvmService } from '../kvm/kvm.service';
import { CredentialsService } from '../assets/credentials.service';
import { CdpBrowser, CdpTarget } from './cdp';
import { FEATURE_DEFAULTS } from '../organizations/organizations.service';
import { detectVendor, VendorConsole } from './vendors';

/** Ports a console browser may open on its BMC: web UI, HTML5 console / virtual media ports of the common vendors. */
export const BMC_PORTS = new Set([80, 443, 5900, 5901, 5902, 5120, 5123, 5124, 5127, 7578, 7582, 8443, 17988, 17990]);
const SESSION_MINUTES = Number(process.env.CONSOLE_SESSION_MINUTES || 30);
/** A browser whose viewer closed is wiped after this long, unless someone reconnects. */
const IDLE_RELEASE_MS = 90_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The password field of a BMC login page: type=password, or a text field named like one (Supermicro's new web UI
 * uses <input type="text" name="pwd"> and masks it itself).
 */
const PASSWORD_FIELDS = `(doc) => [...doc.querySelectorAll('input')].filter((e) => e.type === 'password' || (/^(text|)$/.test(e.type) && /pass|pwd|passwd/i.test([e.name, e.id, e.placeholder, e.autocomplete, e.getAttribute('aria-label')].join(' '))))`;

/**
 * Runs inside the BMC's login page: finds the visible password field (also in same-site frames), fills the user
 * name field before it and the password, and submits. Works on the common BMC login pages without vendor code.
 */
const FILL_LOGIN = `function (user, pass) {
  const visible = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
  const passwordFields = ${PASSWORD_FIELDS};
  const docs = [document];
  for (const f of document.querySelectorAll('iframe,frame')) { try { if (f.contentDocument) docs.push(f.contentDocument); } catch (e) {} }
  for (const doc of docs) {
    const pw = passwordFields(doc).find(visible);
    if (!pw) continue;
    if (pw.dataset.ironwatch === 'filled') return 'filled';
    const fields = [...doc.querySelectorAll('input')].filter((e) => visible(e) && e !== pw && /^(text|email|)$/.test(e.type));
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
    const buttons = [...scope.querySelectorAll('button,input[type=submit],input[type=button],a')].filter(visible);
    // The form's own submit button first (AMI MegaRAC / ASRockRack say "Sign me in"), then anything that reads like one
    const btn = buttons.find((b) => pw.form && b.type === 'submit') || buttons.find((b) => /log ?(me )?in|sign ?(me )?in|submit|^ok$/i.test(((b.innerText || b.value || b.id || b.className || '') + '').trim()));
    setTimeout(() => {
      if (btn) btn.click();
      else if (pw.form) pw.form.requestSubmit ? pw.form.requestSubmit() : pw.form.submit();
      else pw.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
    }, 300);
    return 'filled';
  }
  return 'no-form';
}`;

/** Is a login form still on screen (sign-in not accepted yet)? */
const HAS_LOGIN = `(function () {
  const visible = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
  const passwordFields = ${PASSWORD_FIELDS};
  const docs = [document];
  for (const f of document.querySelectorAll('iframe,frame')) { try { if (f.contentDocument) docs.push(f.contentDocument); } catch (e) {} }
  return docs.some((d) => passwordFields(d).some(visible));
})()`;

/** A console viewer draws the server's screen on a large canvas (or video). Charts on dashboards are smaller. */
const HAS_SCREEN = `(function () {
  const docs = [document];
  for (const f of document.querySelectorAll('iframe,frame')) { try { if (f.contentDocument) docs.push(f.contentDocument); } catch (e) {} }
  return docs.some((d) => [...d.querySelectorAll('canvas,video')].some((c) => { const b = c.getBoundingClientRect(); return b.width >= 400 && b.height >= 300; }));
})()`;

/** Clicks the smallest visible link / button whose text matches (the viewer's launch button). */
const CLICK_LAUNCH = `function (re) {
  const rx = new RegExp(re, 'i');
  const visible = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
  const docs = [document];
  for (const f of document.querySelectorAll('iframe,frame')) { try { if (f.contentDocument) docs.push(f.contentDocument); } catch (e) {} }
  for (const doc of docs) {
    const text = (e) => ((e.innerText || e.value || e.title || e.getAttribute('aria-label') || '') + '').trim();
    const els = [...doc.querySelectorAll('a,button,input[type=button],input[type=submit],[role=button],[role=menuitem],li,span,div')]
      .filter((e) => visible(e) && rx.test(text(e)) && text(e).length < 60)
      .sort((a, b) => text(a).length - text(b).length);
    if (els.length) { els[0].click(); return 'clicked:' + text(els[0]).slice(0, 40); }
  }
  return 'none';
}`;

/** What is on the page when the viewer could not be found: for the log, so the vendor rule can be fixed. No field values. */
const PAGE_SNAPSHOT = `(function () {
  const visible = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
  const text = (e) => ((e.innerText || e.value || e.title || '') + '').trim().replace(/\\s+/g, ' ');
  const items = [];
  for (const e of document.querySelectorAll('a,button,li,span,[role=menuitem],[role=button]')) {
    const t = text(e);
    if (visible(e) && t && t.length < 50 && /remote|console|kvm|html5|launch|viewer/i.test(t) && !items.includes(t)) items.push(t);
  }
  const screens = [...document.querySelectorAll('canvas,video')].map((c) => { const b = c.getBoundingClientRect(); return Math.round(b.width) + 'x' + Math.round(b.height); });
  return JSON.stringify({ url: location.href, title: document.title, items: items.slice(0, 20), screens });
})()`;

export interface ConsoleProgress {
  /** signing-in → opening → ready; manual = the person finishes on the BMC page (reason in message) */
  step: 'signing-in' | 'opening' | 'ready' | 'manual';
  message: string;
  /** Where the viewer is on this vendor's BMC page, for the manual case */
  hint: string;
  vendor: VendorConsole['vendor'];
  vendorLabel: string;
  /** The BMC accepted the saved login (a manual step after this is only about opening the viewer) */
  signedIn: boolean;
}

type ConsoleAsset = {
  id: string;
  hostname: string | null;
  ipmiAddress: string | null;
  ipAddress: string | null;
  agentId: string | null;
  assetType: string | null;
  vendor: string | null;
  model: string | null;
  customerId: string | null;
  datacenter: string | null;
  rack: string | null;
  tags: string[];
  suspendedAt: Date | null;
};
const ASSET_SELECT = { id: true, hostname: true, ipmiAddress: true, ipAddress: true, agentId: true, assetType: true, vendor: true, model: true, customerId: true, datacenter: true, rack: true, tags: true, suspendedAt: true } as const;
/** The slot owner for a customer's console link (no IronWatch user) */
const shareActor = (shareId: string) => `share:${shareId}`;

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
    progress: ConsoleProgress;
    idleTimer?: NodeJS.Timeout;
  } | null;
}

/**
 * Console: one button that shows the server's screen. BMCs with VNC (Dell iDRAC) get IronWatch's own VNC console;
 * every other brand gets its HTML5 console opened in one of IronWatch's browser containers, where IronWatch signs in
 * with the server's saved login and starts the viewer, and streams that browser's screen to the person. Each browser
 * reaches only its session's BMC (through the console proxy here and the server's DC agent) and is wiped afterwards.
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
  /** Which VNC port answered for a server (null = none), kept 10 minutes */
  private readonly vncPorts = new Map<string, { at: number; port: number | null }>();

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

  /**
   * Opens the server's console: VNC when the BMC has it, otherwise its HTML5 console in a console browser.
   * Returns the viewer connection and, for a browser console, the progress of signing in and opening the viewer.
   */
  async openConsole(assetId: string, orgId: string, userId: string) {
    const asset = await this.loadAsset(assetId, orgId);
    await this.access.assertCan(asset, 'kvm');
    const bmcHost = this.bmcHostOf(asset);
    const vendor = detectVendor(asset);

    // 1. IronWatch's own VNC console when the BMC speaks VNC (Dell iDRAC: port 5901)
    const port = await this.vncPort(assetId, asset.agentId, bmcHost, vendor.vncPorts);
    if (port) {
      const vnc = (await this.credentials.findByAsset(assetId)).find((c) => c.type === 'VNC');
      const vncPassword = vnc ? await this.credentials.decryptPassword(vnc.id) : undefined;
      const s = await this.kvm.createSession(assetId, orgId, userId, { port, vncPassword });
      return {
        mode: 'vnc' as const,
        sessionId: s.id,
        wsPath: `/kvm/ws?sessionId=${s.id}&token=${s.token}`,
        endsAt: s.expiresAt,
        server: asset.hostname,
        bmc: `${bmcHost}:${port}`,
        vendor: vendor.vendor,
        vendorLabel: vendor.label,
        // Older iDRACs send no picture with the full encoding list
        compat: vendor.vendor === 'dell',
        hasPassword: !!vncPassword,
      };
    }

    // 2. The BMC's own HTML5 console in a console browser
    return this.openBrowser(asset, bmcHost, vendor, { orgId, actor: userId, trusted: false, endsAt: new Date(Date.now() + SESSION_MINUTES * 60_000) });
  }

  /**
   * A customer's console link onto a BMC without VNC: the BMC's HTML5 console in a console browser, signed in with
   * the login staff saved (the customer never sees it). The link's own clock sets the end; no IronWatch user is involved.
   */
  async openForShare(input: { assetId: string; orgId: string; shareId: string; endsAt: Date }) {
    const asset = await this.loadAsset(input.assetId, input.orgId);
    const bmcHost = this.bmcHostOf(asset);
    return this.openBrowser(asset, bmcHost, detectVendor(asset), { orgId: input.orgId, actor: shareActor(input.shareId), trusted: true, endsAt: input.endsAt, shareId: input.shareId });
  }

  /** Progress of a customer link's browser console (null when none is open). */
  progressForShare(shareId: string): ConsoleProgress | null {
    return this.slots.find((s) => s.session?.userId === shareActor(shareId))?.session?.progress ?? null;
  }

  /** Frees the browser of a customer link that ended (time up, revoked, server suspended). */
  async endForShare(shareId: string) {
    const slot = this.slots.find((s) => s.session?.userId === shareActor(shareId));
    if (slot) await this.release(slot, 'console link ended');
  }

  /** Checks the Console switch (Settings → Features) and loads what the console needs to know about the server. */
  private async loadAsset(assetId: string, orgId: string): Promise<ConsoleAsset> {
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } });
    const features = ((org?.settings as { features?: Record<string, boolean> } | null)?.features ?? {}) as Record<string, boolean>;
    if (!(features.kvm ?? FEATURE_DEFAULTS.kvm)) throw new ForbiddenException('The console is turned off for this organization. Switch it on under Settings → Features.');
    const asset = await this.prisma.asset.findFirst({ where: { id: assetId, organizationId: orgId }, select: ASSET_SELECT });
    if (!asset) throw new NotFoundException('Asset not found');
    return asset;
  }

  private bmcHostOf(asset: ConsoleAsset) {
    const bmcHost = bmcHostOf(asset);
    if (!bmcHost) throw new BadRequestException('Set the BMC address of this server first (Overview → BMC)');
    if (asset.agentId && !this.tunnel.isOnline(asset.agentId)) throw new ServiceUnavailableException('The DC agent for this server is offline. Check that the agent is running in that data center.');
    return bmcHost;
  }

  /**
   * Opens the BMC's HTML5 console in a console browser. `trusted` skips the manage check before the saved login is
   * typed in (a customer link was issued by an administrator); staff are checked against their own rights.
   */
  private async openBrowser(asset: ConsoleAsset, bmcHost: string, vendor: VendorConsole, opts: { orgId: string; actor: string; trusted: boolean; endsAt: Date; shareId?: string }) {
    const assetId = asset.id;
    if (!this.slots.length) throw new ServiceUnavailableException(`${bmcHost} has no VNC console and this IronWatch server has no console browsers set up (CONSOLE_BROWSERS).`);
    if (!(await this.tunnel.probe(asset.agentId, bmcHost, 443, 4000))) {
      throw new ServiceUnavailableException(`${bmcHost} does not answer on its web port (443). Check the BMC address and that it is on.`);
    }
    // The same person (or link) reopening the same server gets their browser back
    const mine = this.slots.find((s) => s.session?.assetId === assetId && s.session.userId === opts.actor);
    const slot = mine ?? this.slots.find((s) => !s.session);
    if (!slot) throw new ServiceUnavailableException(`All ${this.slots.length} console browsers are in use. Try again in a few minutes.`);

    const ip = await this.ipOf(slot);
    const browser = new CdpBrowser(ip);
    let up = false;
    for (let i = 0; i < 20 && !up; i++) {
      up = await browser.alive();
      if (!up) await sleep(500);
    }
    if (!up) throw new ServiceUnavailableException('The console browser is not running');

    if (mine?.session) {
      this.kvm.terminateSession(mine.session.kvmSessionId).catch(() => undefined);
    } else {
      await this.wipe(browser);
    }
    const endsAt = mine?.session?.endsAt ?? opts.endsAt;
    const kvmSession = this.kvm.createLocalSession({ assetId, orgId: opts.orgId, userId: opts.actor, host: ip, port: 5900, stopAt: endsAt, shareId: opts.shareId });
    const progress: ConsoleProgress = mine?.session?.progress ?? { step: 'signing-in', message: 'Signing in to the BMC…', hint: vendor.hint, vendor: vendor.vendor, vendorLabel: vendor.label, signedIn: false };
    slot.session = { kvmSessionId: kvmSession.id, assetId, orgId: opts.orgId, userId: opts.actor, bmcHost, agentId: asset.agentId, endsAt, viewers: 0, progress };
    if (!mine) {
      await this.navigate(browser, `https://${bmcHost}/`);
      void this.drive(browser, asset, slot, vendor, opts.trusted).catch((e) => this.logger.warn(`Console automation for ${assetId}: ${e instanceof Error ? e.message : e}`));
    }
    this.logger.log(`Console (${vendor.label}) for ${asset.hostname ?? assetId} in ${slot.name} by ${opts.actor}`);
    return {
      mode: 'browser' as const,
      sessionId: kvmSession.id,
      wsPath: `/kvm/ws?sessionId=${kvmSession.id}&token=${kvmSession.token}`,
      endsAt,
      server: asset.hostname,
      bmc: bmcHost,
      vendor: vendor.vendor,
      vendorLabel: vendor.label,
      progress,
    };
  }

  /** How far the automatic sign-in and viewer opening got (VNC consoles are ready at once). */
  progress(kvmSessionId: string): ConsoleProgress {
    const slot = this.slots.find((s) => s.session?.kvmSessionId === kvmSessionId);
    if (slot?.session) return slot.session.progress;
    const s = this.kvm.getSession(kvmSessionId);
    return { step: 'ready', message: 'Connected', hint: '', vendor: 'generic', vendorLabel: s.protocol === 'vnc' ? 'VNC' : 'Console', signedIn: true };
  }

  /** Ends a session (the person pressed End); only its owner or an unrestricted user. */
  async end(kvmSessionId: string, userId: string) {
    const slot = this.slots.find((s) => s.session?.kvmSessionId === kvmSessionId);
    if (!slot?.session) {
      await this.kvm.terminateSession(kvmSessionId).catch(() => undefined);
      return { ok: true };
    }
    if (slot.session.userId !== userId) await this.access.assertUnrestricted();
    await this.release(slot, 'ended');
    return { ok: true };
  }

  /** The first of the vendor's VNC ports that is open and greets with "RFB"; remembered 10 minutes. */
  private async vncPort(assetId: string, agentId: string | null, host: string, ports: number[]) {
    const hit = this.vncPorts.get(assetId);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.port;
    let found: number | null = null;
    for (const port of ports) {
      if ((await this.tunnel.probe(agentId, host, port, 4000).catch(() => false)) && (await this.kvm.isVnc(agentId, host, port))) {
        found = port;
        break;
      }
    }
    this.vncPorts.set(assetId, { at: Date.now(), port: found });
    return found;
  }

  // ── Automatic sign-in and viewer ─────────────────────────────────────────

  /** Signs in with the saved login, opens the vendor's HTML5 viewer and puts it full screen; reports each step. */
  private async drive(browser: CdpBrowser, asset: ConsoleAsset, slot: Slot, vendor: VendorConsole, trusted: boolean) {
    const session = slot.session!;
    const alive = () => slot.session === session;
    const set = (step: ConsoleProgress['step'], message: string) => {
      session.progress = { ...session.progress, step, message };
    };

    const signed = await this.signIn(browser, asset, slot, trusted);
    if (!alive()) return;
    if (signed === 'no-login') return set('manual', `IronWatch has no BMC login saved for this server (Credentials → Redfish or IPMI). Sign in on the BMC page, then open ${vendor.hint}.`);
    if (signed === 'not-allowed') return set('manual', `Sign in on the BMC page, then open ${vendor.hint}.`);
    if (signed === 'no-form') return set('manual', `The BMC page shows no sign-in form that IronWatch recognises. Sign in yourself, then open ${vendor.hint}.`);
    // Wait for the BMC to accept the login (the password field goes away)
    if (!(await this.loginGone(browser, alive))) {
      if (alive()) set('manual', `The BMC did not accept the saved login (Credentials → Redfish / IPMI). Sign in yourself, then open ${vendor.hint}.`);
      return;
    }
    session.progress = { ...session.progress, signedIn: true };

    set('opening', `Opening the ${vendor.label} console…`);
    // 1. The signed-in page's own menu: single-page BMC UIs (Supermicro, AMI) keep the login only inside that page
    if (await this.launch(browser, vendor, alive)) return set('ready', 'Connected');
    // 2. The viewer's own page
    for (const path of vendor.viewerPaths) {
      if (!alive()) return;
      await this.navigate(browser, `https://${session.bmcHost}${path}`).catch(() => undefined);
      if (await this.screenAppears(browser, alive, 4)) return set('ready', 'Connected');
      // Opening a page directly logged the session out: sign in again and use the menu
      if (await this.anyPage(browser, HAS_LOGIN)) {
        const again = await this.signIn(browser, asset, slot, trusted);
        if (again === 'filled' && (await this.loginGone(browser, alive)) && (await this.launch(browser, vendor, alive))) return set('ready', 'Connected');
        break;
      }
    }
    if (!alive()) return;
    this.logger.log(`Console: the ${vendor.label} viewer on ${session.bmcHost} did not open by itself; page: ${await this.snapshot(browser)}`);
    set('manual', `Signed in, but the console viewer did not open by itself. On the BMC page open ${vendor.hint}.`);
  }

  /** Clicks the vendor's menu entry, then its launch button; true when the server's screen appeared. */
  private async launch(browser: CdpBrowser, vendor: VendorConsole, alive: () => boolean) {
    const click = (text: string) => this.anyPage(browser, `(${CLICK_LAUNCH})(${JSON.stringify(text)})`, (v) => typeof v === 'string' && v.startsWith('clicked'));
    if (vendor.menuText && (await click(vendor.menuText))) await sleep(2500);
    if (!alive()) return false;
    const clicked = await click(vendor.launchText);
    // The menu entry alone may have opened the viewer
    return this.screenAppears(browser, alive, clicked ? 10 : 2);
  }

  private async screenAppears(browser: CdpBrowser, alive: () => boolean, tries: number) {
    for (let i = 0; i < tries && alive(); i++) {
      await sleep(1500);
      if (await this.screenReady(browser)) return true;
    }
    return false;
  }

  /** True once no login form is on screen any more (the BMC accepted the login), within 20 s. */
  private async loginGone(browser: CdpBrowser, alive: () => boolean) {
    for (let i = 0; i < 20 && alive(); i++) {
      await sleep(1000);
      if (!(await this.anyPage(browser, HAS_LOGIN))) return true;
    }
    return false;
  }

  /** The first page's address, title and console-looking menu items, for the log. */
  private async snapshot(browser: CdpBrowser) {
    const pages = (await browser.targets().catch(() => [] as CdpTarget[])).filter((t) => t.type === 'page');
    const out: string[] = [];
    for (const page of pages) {
      const res = (await browser.pageCommand(page, 'Runtime.evaluate', { expression: PAGE_SNAPSHOT, returnByValue: true }).catch(() => null)) as { result?: { value?: unknown } } | null;
      if (typeof res?.result?.value === 'string') out.push(res.result.value);
    }
    return out.join(' | ') || 'no page';
  }

  /**
   * Fills the BMC's login page with the login saved for this server, inside the console browser: the password never
   * reaches the person's screen or computer. Only for people who may manage the server (the BMC page gives full
   * control) and for customer links an administrator issued; others sign in themselves. Waits up to 30 s for the
   * login page to appear.
   */
  private async signIn(browser: CdpBrowser, asset: ConsoleAsset, slot: Slot, trusted: boolean): Promise<'filled' | 'no-form' | 'no-login' | 'not-allowed'> {
    if (!trusted) {
      try {
        await this.access.assertCan(asset, 'manage');
      } catch {
        return 'not-allowed';
      }
    }
    const creds = await this.credentials.findByAsset(asset.id);
    const cred = creds.find((c) => c.type === 'REDFISH' && c.username) ?? creds.find((c) => c.type === 'IPMI' && c.username);
    if (!cred?.username) return 'no-login';
    const session = slot.session;
    const password = await this.credentials.decryptPassword(cred.id);
    const script = `(${FILL_LOGIN})(${JSON.stringify(cred.username)}, ${JSON.stringify(password)})`;
    for (let i = 0; i < 30 && slot.session === session; i++) {
      await sleep(1000);
      if (await this.anyPage(browser, script, (v) => v === 'filled')) {
        this.logger.log(`Console: signed in to the BMC of ${asset.id} with its saved login`);
        return 'filled';
      }
    }
    return 'no-form';
  }

  /** Runs an expression in every open page (the BMC page and any viewer window it opened); true when one matches. */
  private async anyPage(browser: CdpBrowser, expression: string, test: (v: unknown) => boolean = (v) => v === true) {
    const pages = (await browser.targets().catch(() => [] as CdpTarget[])).filter((t) => t.type === 'page');
    for (const page of pages) {
      const res = (await browser.pageCommand(page, 'Runtime.evaluate', { expression, returnByValue: true }).catch(() => null)) as { result?: { value?: unknown } } | null;
      if (res && test(res.result?.value)) return true;
    }
    return false;
  }

  /** A page draws the server's screen: bring that window to the front, full screen. */
  private async screenReady(browser: CdpBrowser) {
    const pages = (await browser.targets().catch(() => [] as CdpTarget[])).filter((t) => t.type === 'page');
    for (const page of pages) {
      const res = (await browser.pageCommand(page, 'Runtime.evaluate', { expression: HAS_SCREEN, returnByValue: true }).catch(() => null)) as { result?: { value?: unknown } } | null;
      if (res?.result?.value === true) {
        await browser.fullscreen(page).catch(() => undefined);
        return true;
      }
    }
    return false;
  }

  // ── Browser lifetime ────────────────────────────────────────────────────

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
    this.logger.log(`Console in ${slot.name} closed (${why})`);
  }

  /**
   * Back to an empty browser: Chromium is closed and the container starts it again with a brand-new profile
   * (no cookies, cache, saved logins or open BMC pages from the session before).
   */
  private async wipe(browser: CdpBrowser) {
    await browser.browserCommand('Browser.close').catch(() => undefined);
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      if (await browser.alive()) {
        const t = await browser.targets().catch(() => []);
        if (t.some((x) => x.type === 'page')) return;
      }
    }
    throw new ServiceUnavailableException('The console browser did not restart');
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
    } catch (err) {
      this.logger.warn(`Console browser ${slot.name} could not reach ${host}:${port}: ${err instanceof Error ? err.message : err}`);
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
