import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BadRequestException } from '@nestjs/common';
import { CredentialType, OrgRole, Prisma } from '@prisma/client';
import { isIP } from 'net';
import { PrismaService } from '../../prisma/prisma.service';
import { EncryptionUtil } from '../../common/utils/encryption.util';
import { isPrivateAddress } from '../../common/utils/network-policy';
import { weaknesses } from '../vault/vault.service';

export type Severity = 'critical' | 'warning' | 'info';
export interface Check {
  id: string;
  severity: Severity;
  ok: boolean;
  title: string;
  detail: string;
  /** Where to fix it in IronWatch */
  href?: string;
  items?: string[];
}

/**
 * Security checklist: things that make IronWatch or the BMCs easy to attack, worst first. "Serious threats" are the
 * critical checks that fail.
 */
@Injectable()
export class ChecklistService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async policy(orgId: string) {
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } });
    return { requireAdminMfa: (org?.settings as { security?: { requireAdminMfa?: boolean } } | null)?.security?.requireAdminMfa === true };
  }

  /** Owners only; refuses to switch it on for someone who has not set up 2-step sign-in themselves. */
  async setPolicy(orgId: string, requireAdminMfa: boolean, actor: { sub: string }) {
    if (requireAdminMfa) {
      const me = await this.prisma.user.findUnique({ where: { id: actor.sub }, select: { mfaEnabled: true } });
      if (!me?.mfaEnabled) throw new BadRequestException('Turn on 2-step sign-in for your own account first (Settings → My account)');
    }
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } });
    const settings = (org?.settings ?? {}) as Record<string, unknown>;
    const security = { ...((settings.security as Record<string, unknown>) ?? {}), requireAdminMfa };
    await this.prisma.organization.update({ where: { id: orgId }, data: { settings: { ...settings, security } as Prisma.InputJsonValue } });
    await this.prisma.auditLog.create({ data: { orgId, userId: actor.sub, action: 'SECURITY_POLICY', resource: 'organization', resourceId: orgId, newValue: { requireAdminMfa } } });
    return { requireAdminMfa };
  }

  /** Active rules that reach no active channel, in an organization where nobody gets alerts in the app either. */
  private async silentRules(orgId: string): Promise<string[]> {
    const [rules, channels, devices] = await Promise.all([
      this.prisma.alertRule.findMany({ where: { organizationId: orgId, isActive: true }, select: { name: true, channelIds: true } }),
      this.prisma.alertChannel.findMany({ where: { organizationId: orgId, isActive: true }, select: { id: true } }),
      this.prisma.pushSubscription.count({ where: { organizationId: orgId } }).catch(() => 0),
    ]);
    if (devices > 0) return [];
    const live = new Set(channels.map((c) => c.id));
    return rules.filter((r) => !r.channelIds.some((id) => live.has(id))).map((r) => r.name);
  }

  async run(orgId: string): Promise<{ checks: Check[]; serious: number; warnings: number; score: number }> {
    const [publicBmcs, weak, admins, openKeys, attacks, silentRules] = await Promise.all([
      this.publicBmcs(orgId),
      this.weakPasswords(orgId),
      this.prisma.organizationMember.findMany({
        where: { organizationId: orgId, isActive: true, role: { in: [OrgRole.OWNER, OrgRole.ADMIN] }, user: { isActive: true, mfaEnabled: false } },
        select: { user: { select: { email: true } } },
      }),
      this.prisma.apiKey.findMany({ where: { organizationId: orgId, revokedAt: null, allowedIps: { isEmpty: true } }, select: { name: true } }),
      this.prisma.securityEvent.count({ where: { organizationId: orgId, createdAt: { gt: new Date(Date.now() - 86_400_000) }, severity: { in: ['WARNING', 'ERROR', 'CRITICAL'] } } }).catch(() => 0),
      this.silentRules(orgId),
    ]);

    const appUrl = process.env.APP_URL ?? process.env.PUBLIC_APP_URL ?? '';
    const host = (() => {
      try {
        return new URL(appUrl).hostname;
      } catch {
        return '';
      }
    })();
    const noDomain = !host || isIP(host) !== 0 || host === 'localhost';
    const smtp = !!(process.env.SMTP_HOST && process.env.SMTP_USER);
    const offsite = !!process.env.OFFSITE_BACKUP_TARGET;

    const checks: Check[] = [
      {
        id: 'alerts-delivered',
        severity: 'critical',
        ok: silentRules.length === 0,
        title: silentRules.length ? `${silentRules.length} alert rule${silentRules.length === 1 ? ' sends' : 's send'} to nobody` : 'Every alert rule reaches someone',
        detail: 'A rule without a working channel fires silently: a server can go down and nobody is told. Add a Telegram, WhatsApp or email channel under Alerts → Channels and choose it in each rule.',
        href: '/alerts',
        items: silentRules,
      },
      {
        id: 'public-bmc',
        severity: 'critical',
        ok: publicBmcs.length === 0,
        title: publicBmcs.length ? `${publicBmcs.length} BMC${publicBmcs.length === 1 ? ' is' : 's are'} on a public internet address` : 'No BMC on a public internet address',
        detail: 'BMCs have old firmware and full control of the server. Keep them on a private network reached through a DC agent, or at least allow only IronWatch\'s IP in the BMC\'s IP filter.',
        href: '/assets',
        items: publicBmcs,
      },
      {
        id: 'weak-bmc-passwords',
        severity: 'critical',
        ok: weak.length === 0,
        title: weak.length ? `${weak.length} BMC password${weak.length === 1 ? ' is' : 's are'} factory default or weak` : 'No weak BMC passwords',
        detail: 'Default passwords such as calvin or ADMIN are the first thing attackers try. Rotate them in the password vault.',
        href: '/security',
        items: weak,
      },
      {
        id: 'admin-2fa',
        severity: 'critical',
        ok: admins.length === 0,
        title: admins.length ? `${admins.length} owner${admins.length === 1 ? '' : 's'}/admin${admins.length === 1 ? '' : 's'} without 2-step sign-in` : 'Every owner and admin uses 2-step sign-in',
        detail: 'An admin account can power off every server. Turn on 2-step sign-in under Settings → My account.',
        href: '/settings',
        items: admins.map((a) => a.user.email),
      },
      {
        id: 'https-domain',
        severity: 'warning',
        ok: !noDomain,
        title: noDomain ? 'IronWatch runs on an IP address with a self-signed certificate' : 'IronWatch has its own domain',
        detail: 'Browsers warn about the certificate and people learn to click through warnings. Point a domain at the server and use a Let\'s Encrypt certificate.',
        items: noDomain && host ? [host] : undefined,
      },
      {
        id: 'offsite-backup',
        severity: 'warning',
        ok: offsite,
        title: offsite ? 'Backups are copied off the server' : 'Backups are kept only on this server',
        detail: 'If the server or its disk is lost, the backups go with it. Copy them to another place (S3, Backblaze, another server).',
      },
      {
        id: 'api-key-ip',
        severity: 'warning',
        ok: openKeys.length === 0,
        title: openKeys.length ? `${openKeys.length} API key${openKeys.length === 1 ? ' works' : 's work'} from any address` : 'Every API key is limited to known addresses',
        detail: 'Limit each key to your billing server\'s IP so a leaked key is useless elsewhere.',
        href: '/integrations',
        items: openKeys.map((k) => k.name),
      },
      {
        id: 'email',
        severity: 'info',
        ok: smtp,
        title: smtp ? 'Email alerts can be sent' : 'Email is not set up',
        detail: 'Without SMTP, alerts and reports go only to Telegram, WhatsApp, Slack or webhooks.',
        href: '/alerts',
      },
      {
        id: 'attacks',
        severity: 'info',
        ok: attacks === 0,
        title: attacks ? `${attacks} attack warning${attacks === 1 ? '' : 's'} in the last 24 hours` : 'No attack warnings in the last 24 hours',
        detail: 'Login floods and scans against IronWatch or the BMCs. Addresses that keep trying are blocked automatically.',
        href: '/security',
      },
    ];
    const rank: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
    checks.sort((a, b) => Number(a.ok) - Number(b.ok) || rank[a.severity] - rank[b.severity]);
    const serious = checks.filter((c) => !c.ok && c.severity === 'critical').length;
    const warnings = checks.filter((c) => !c.ok && c.severity === 'warning').length;
    const weight: Record<Severity, number> = { critical: 25, warning: 10, info: 3 };
    const score = Math.max(0, 100 - checks.filter((c) => !c.ok).reduce((s, c) => s + weight[c.severity], 0));
    return { checks, serious, warnings, score };
  }

  private async publicBmcs(orgId: string) {
    const assets = await this.prisma.asset.findMany({ where: { organizationId: orgId }, select: { hostname: true, ipmiAddress: true, ipAddress: true, assetType: true, agentId: true } });
    const bmcTypes = new Set(['BMC', 'OPENBMC', 'IDRAC', 'ILO']);
    return assets
      .map((a) => ({ a, bmc: a.ipmiAddress?.trim() || (bmcTypes.has(a.assetType) ? a.ipAddress?.trim() : '') }))
      .filter(({ bmc }) => bmc && isIP(bmc) && !isPrivateAddress(bmc))
      .map(({ a, bmc }) => `${a.hostname ?? 'server'} (${bmc})`);
  }

  private async weakPasswords(orgId: string) {
    const key = this.config.get<string>('app.encryptionKey') ?? '';
    const creds = await this.prisma.assetCredential.findMany({
      where: { type: { in: [CredentialType.REDFISH, CredentialType.IPMI] }, asset: { organizationId: orgId } },
      select: { username: true, password: true, asset: { select: { hostname: true } } },
    });
    const out: string[] = [];
    for (const c of creds) {
      let plain: string | undefined;
      try {
        plain = c.password ? EncryptionUtil.decrypt(c.password, key) : undefined;
      } catch {
        plain = undefined;
      }
      if (plain && weaknesses(plain, c.username).length) out.push(`${c.asset.hostname ?? 'server'} (${c.username ?? 'user'})`);
    }
    return out;
  }
}
