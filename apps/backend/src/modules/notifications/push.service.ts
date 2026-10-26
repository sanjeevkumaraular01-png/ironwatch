import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as webpush from 'web-push';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access/access.service';
import { EncryptionUtil } from '../../common/utils/encryption.util';
import type { AlertNotification } from './notifications.service';

export const PUSH_SEVERITIES = ['INFO', 'WARNING', 'CRITICAL'] as const;
export type PushSeverity = (typeof PUSH_SEVERITIES)[number];
const rank = (s: string) => Math.max(0, PUSH_SEVERITIES.indexOf(s as PushSeverity));

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
  severity: PushSeverity;
}

type Keys = { publicKey: string; privateKey: string };

/**
 * Alerts on phones and desktops (Web Push): people turn it on per device in the IronWatch app, and every alert
 * that goes to the alert channels also goes to the devices of the people allowed to see that server.
 */
@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private keys: Promise<Keys> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly access: AccessService,
  ) {}

  private get encKey() {
    return this.config.get<string>('app.encryptionKey') ?? '';
  }

  /** VAPID key pair: from VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY, else created once and kept (encrypted) in the database. */
  private vapid(): Promise<Keys> {
    this.keys ??= (async () => {
      const pub = process.env.VAPID_PUBLIC_KEY;
      const priv = process.env.VAPID_PRIVATE_KEY;
      if (pub && priv) return { publicKey: pub, privateKey: priv };
      const read = async () => {
        const row = await this.prisma.appKey.findUnique({ where: { name: 'vapid' } });
        return row ? (JSON.parse(EncryptionUtil.decrypt(row.value, this.encKey)) as Keys) : null;
      };
      const existing = await read();
      if (existing) return existing;
      const fresh = webpush.generateVAPIDKeys();
      try {
        await this.prisma.appKey.create({ data: { name: 'vapid', value: EncryptionUtil.encrypt(JSON.stringify(fresh), this.encKey) } });
        return fresh;
      } catch {
        // Another instance created it first
        return (await read()) ?? fresh;
      }
    })().catch((err) => {
      this.keys = null;
      throw err;
    });
    return this.keys;
  }

  /** Push services want a contact: the app's https address, else a mailto. */
  private get subject() {
    const url = this.config.get<string>('app.url') ?? '';
    return process.env.VAPID_SUBJECT || (/^https:\/\//.test(url) && !/localhost|127\.0\.0\.1/.test(url) ? url : 'mailto:noc@ironwatch.invalid');
  }

  async publicKey() {
    return { publicKey: (await this.vapid()).publicKey };
  }

  async subscribe(userId: string, orgId: string, sub: { endpoint: string; p256dh: string; auth: string; deviceName?: string; minSeverity?: string }) {
    const data = {
      userId,
      organizationId: orgId,
      p256dh: sub.p256dh,
      auth: sub.auth,
      deviceName: sub.deviceName?.slice(0, 80) || null,
      ...(sub.minSeverity && { minSeverity: sub.minSeverity }),
    };
    // A device that changes hands (another person signs in on it) moves to that person
    return this.prisma.pushSubscription.upsert({
      where: { endpoint: sub.endpoint },
      create: { endpoint: sub.endpoint, ...data },
      update: data,
      select: { id: true, deviceName: true, minSeverity: true, createdAt: true, lastSentAt: true },
    });
  }

  list(userId: string, orgId: string) {
    return this.prisma.pushSubscription.findMany({
      where: { userId, organizationId: orgId },
      select: { id: true, endpoint: true, deviceName: true, minSeverity: true, createdAt: true, lastSentAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async update(id: string, userId: string, minSeverity: string) {
    const r = await this.prisma.pushSubscription.updateMany({ where: { id, userId }, data: { minSeverity } });
    if (!r.count) throw new NotFoundException('Device not found');
    return { ok: true };
  }

  async remove(id: string, userId: string) {
    const r = await this.prisma.pushSubscription.deleteMany({ where: { id, userId } });
    if (!r.count) throw new NotFoundException('Device not found');
    return { ok: true };
  }

  /** A test notification to all of this person's devices. */
  async test(userId: string, orgId: string) {
    const subs = await this.prisma.pushSubscription.findMany({ where: { userId, organizationId: orgId } });
    let sent = 0;
    for (const s of subs) {
      if (await this.send(s, { title: 'IronWatch notifications work', body: 'Alerts for your servers will appear here.', url: '/dashboard', tag: 'test', severity: 'INFO' })) sent++;
    }
    return { devices: subs.length, sent };
  }

  /**
   * Sends an alert to every device that should get it: alerts about a server go to people who may see that
   * server; organization-wide notices (no server) only to owners and admins. orgId null = IronWatch itself
   * (super admins only).
   */
  async notify(orgId: string | null, alert: AlertNotification) {
    const subs = await this.prisma.pushSubscription.findMany({
      where: orgId ? { organizationId: orgId } : { user: { isSuperAdmin: true } },
      include: { user: { select: { isActive: true, isSuperAdmin: true } } },
    });
    const wanted = subs.filter((s) => s.user.isActive && rank(alert.severity) >= rank(s.minSeverity));
    if (!wanted.length) return 0;

    const asset = alert.assetId
      ? await this.prisma.asset.findUnique({ where: { id: alert.assetId }, select: { id: true, organizationId: true, customerId: true, datacenter: true, rack: true, tags: true } })
      : null;
    const allowed = new Map<string, { ok: boolean; customer: boolean }>();
    const mayReceive = async (userId: string, subOrg: string, superAdmin: boolean) => {
      const key = `${userId}:${subOrg}`;
      if (!allowed.has(key)) {
        const m = await this.prisma.organizationMember.findFirst({ where: { userId, organizationId: subOrg, isActive: true }, select: { role: true } });
        let ok = false;
        if (m || superAdmin) {
          const role = m?.role ?? 'OWNER';
          if (asset) ok = asset.organizationId === subOrg && (await this.access.load(userId, subOrg, role, superAdmin)).can(asset, 'view');
          else ok = superAdmin || role === 'OWNER' || role === 'ADMIN';
        }
        allowed.set(key, { ok, customer: m?.role === 'CUSTOMER' });
      }
      return allowed.get(key)!;
    };

    const host = alert.assetHostname ? `${alert.assetHostname}: ` : '';
    let sent = 0;
    for (const s of wanted) {
      const who = await mayReceive(s.userId, s.organizationId, s.user.isSuperAdmin);
      if (!who.ok) continue;
      const payload: PushPayload = {
        title: `${alert.severity === 'CRITICAL' ? 'Critical' : alert.severity === 'WARNING' ? 'Warning' : 'Info'}: ${alert.title}`,
        body: `${host}${alert.message}`.slice(0, 300),
        url: who.customer ? '/portal' : alert.assetId ? `/assets/${alert.assetId}` : '/alerts',
        tag: alert.assetId ? `asset-${alert.assetId}-${alert.ruleId ?? alert.title}` : undefined,
        severity: alert.severity,
      };
      if (await this.send(s, payload)) sent++;
    }
    return sent;
  }

  /** One device; a device the push service no longer knows (uninstalled, permission withdrawn) is removed. */
  private async send(s: { id: string; endpoint: string; p256dh: string; auth: string }, payload: PushPayload) {
    try {
      const keys = await this.vapid();
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), {
        vapidDetails: { subject: this.subject, publicKey: keys.publicKey, privateKey: keys.privateKey },
        TTL: 24 * 3600,
        urgency: payload.severity === 'CRITICAL' ? 'high' : 'normal',
        timeout: 15_000,
      });
      await this.prisma.pushSubscription.update({ where: { id: s.id }, data: { lastSentAt: new Date() } }).catch(() => undefined);
      return true;
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await this.prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => undefined);
      } else {
        this.logger.warn(`Push to device ${s.id} failed: ${status ? `HTTP ${status}` : err instanceof Error ? err.message : err}`);
      }
      return false;
    }
  }
}
