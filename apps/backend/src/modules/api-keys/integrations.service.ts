import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { OrgRole, Prisma } from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access/access.service';
import type { AssetAction } from '../../common/access/access-rules';
import { AuditService } from '../audit/audit.service';
import { IpmiService } from '../ipmi/ipmi.service';
import { ConsoleShareService } from '../console-share/console-share.service';
import { CustomersService } from '../customers/customers.service';
import { SlaService } from '../sla/sla.service';
import { AuthenticatedKey, sha256 } from './api-keys.service';

/** What a billing system gets about a server: never the BMC address, credentials, agents or notes. */
const SERVER_FIELDS = {
  id: true,
  hostname: true,
  ipAddress: true,
  status: true,
  vendor: true,
  model: true,
  serialNumber: true,
  datacenter: true,
  rack: true,
  lastSeenAt: true,
  suspendedAt: true,
  suspendReason: true,
  customer: { select: { id: true, name: true, externalRef: true } },
} satisfies Prisma.AssetSelect;

export const POWER = { on: 'power_on', off: 'power_off', restart: 'reset' } as const;
export const SSO_SECONDS = 60;

/** The work behind the integration API used by WHMCS and scripts. Every change is in the audit log. */
@Injectable()
export class IntegrationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly ipmi: IpmiService,
    private readonly shares: ConsoleShareService,
    private readonly customers: CustomersService,
    private readonly sla: SlaService,
  ) {}

  private log(key: AuthenticatedKey, action: string, resourceId: string, ip: string | undefined, newValue?: Record<string, unknown>, status = 'success') {
    return this.audit.log({ orgId: key.organizationId, action, resource: 'asset', resourceId, ipAddress: ip, newValue, status, metadata: { apiKeyId: key.id, apiKeyName: key.name } });
  }

  /** The server if the key may do `action` to it; 404 when it is outside the key's reach. */
  private async server(key: AuthenticatedKey, id: string, action: AssetAction) {
    const a = await this.prisma.asset.findFirst({
      where: { id, organizationId: key.organizationId },
      select: { id: true, customerId: true, datacenter: true, rack: true, tags: true, suspendedAt: true, hostname: true },
    });
    if (!a) throw new NotFoundException('Server not found');
    await this.access.assertCan(a, action);
    return a;
  }

  async list(key: AuthenticatedKey, q: { search?: string; serial?: string; ip?: string; clientId?: string }) {
    const and: Prisma.AssetWhereInput[] = [{ organizationId: key.organizationId }, await this.access.assetWhere()];
    if (q.serial) and.push({ serialNumber: { equals: q.serial.trim(), mode: 'insensitive' } });
    if (q.ip) and.push({ ipAddress: q.ip.trim() });
    if (q.clientId) and.push({ customer: { externalRef: q.clientId.trim() } });
    if (q.search) {
      const s = q.search.trim();
      and.push({ OR: [{ hostname: { contains: s, mode: 'insensitive' } }, { serialNumber: { contains: s, mode: 'insensitive' } }, { ipAddress: { contains: s } }] });
    }
    return this.prisma.asset.findMany({ where: { AND: and }, select: SERVER_FIELDS, orderBy: { hostname: 'asc' }, take: 500 });
  }

  async get(key: AuthenticatedKey, id: string) {
    await this.server(key, id, 'view');
    return this.prisma.asset.findUniqueOrThrow({ where: { id }, select: SERVER_FIELDS });
  }

  async powerState(key: AuthenticatedKey, id: string) {
    await this.server(key, id, 'view');
    const s = (await Promise.race([this.ipmi.getStatus(id, key.organizationId), new Promise((r) => setTimeout(() => r(null), 50_000))])) as { powerState?: string } | null;
    return { powerState: s?.powerState ?? 'unknown' };
  }

  async power(key: AuthenticatedKey, id: string, action: keyof typeof POWER, ip?: string) {
    await this.server(key, id, 'power');
    const r = await this.ipmi.powerAction(id, key.organizationId, POWER[action]);
    await this.log(key, 'API_POWER', id, ip, { action });
    return { done: true, message: (r as { message?: string }).message ?? 'Sent' };
  }

  async console(key: AuthenticatedKey, id: string, origin: string, ip?: string) {
    await this.server(key, id, 'kvm');
    const share = await this.shares.create(id, key.organizationId, key.createdById ?? '', origin);
    await this.log(key, 'API_CONSOLE_LINK', id, ip);
    return { url: share.url, minutes: share.minutes, openBy: share.openBy };
  }

  async uptime(key: AuthenticatedKey, id: string, month: string) {
    await this.server(key, id, 'view');
    const r = await this.sla.report(key.organizationId, month, undefined, id);
    const s = r.servers[0];
    return { month: r.month, partial: r.partial, percent: s?.percent ?? null, downMinutes: s?.downMinutes ?? 0, outages: s?.outages ?? [] };
  }

  /**
   * Gives a server to a billing client: finds or creates the customer by the client id, assigns the server and lifts a
   * suspension. Refuses a server that belongs to another customer; terminate that service first.
   */
  async provision(key: AuthenticatedKey, dto: { serverId: string; clientId: string; name: string; email?: string }, ip?: string) {
    const a = await this.server(key, dto.serverId, 'manage');
    const ref = dto.clientId.trim();
    let customer = await this.prisma.customer.findFirst({ where: { organizationId: key.organizationId, externalRef: ref } });
    if (!customer) {
      const taken = await this.prisma.customer.findFirst({ where: { organizationId: key.organizationId, name: dto.name.trim() }, select: { id: true } });
      customer = await this.prisma.customer.create({
        data: { organizationId: key.organizationId, name: taken ? `${dto.name.trim()} (#${ref})` : dto.name.trim(), externalRef: ref, email: dto.email?.trim().toLowerCase() || null },
      });
    }
    if (!customer.isActive) throw new ConflictException('This customer is switched off in IronWatch');
    if (a.customerId && a.customerId !== customer.id) throw new ConflictException('The server belongs to another customer. Terminate that service first.');
    await this.prisma.asset.update({ where: { id: a.id }, data: { customerId: customer.id, suspendedAt: null, suspendReason: null } });
    await this.log(key, 'API_PROVISION', a.id, ip, { customerId: customer.id, clientId: ref });
    return { serverId: a.id, customerId: customer.id, customerName: customer.name };
  }

  async suspend(key: AuthenticatedKey, id: string, dto: { reason?: string; powerOff?: boolean }, ip?: string) {
    const a = await this.server(key, id, 'manage');
    if (!a.customerId) throw new BadRequestException('The server is not assigned to a customer');
    await this.prisma.asset.update({ where: { id }, data: { suspendedAt: new Date(), suspendReason: dto.reason?.trim().slice(0, 200) || 'Suspended by billing' } });
    const ended = await this.shares.endForAsset(id, 'The server was suspended');
    let powered: string | null = null;
    if (dto.powerOff) {
      powered = await this.ipmi
        .powerAction(id, key.organizationId, 'power_off')
        .then(() => 'off')
        .catch((e: Error) => `power off failed: ${e.message}`);
    }
    await this.log(key, 'API_SUSPEND', id, ip, { reason: dto.reason ?? null, powerOff: !!dto.powerOff, consolesEnded: ended, powered });
    return { suspended: true, consolesEnded: ended, power: powered };
  }

  async unsuspend(key: AuthenticatedKey, id: string, ip?: string) {
    await this.server(key, id, 'manage');
    await this.prisma.asset.update({ where: { id }, data: { suspendedAt: null, suspendReason: null } });
    await this.log(key, 'API_UNSUSPEND', id, ip);
    return { suspended: false };
  }

  /** Takes the server away from its customer (service cancelled). */
  async terminate(key: AuthenticatedKey, id: string, dto: { powerOff?: boolean }, ip?: string) {
    const a = await this.server(key, id, 'manage');
    await this.prisma.asset.update({ where: { id }, data: { customerId: null, suspendedAt: null, suspendReason: null } });
    const ended = await this.shares.endForAsset(id, 'The service ended');
    let powered: string | null = null;
    if (dto.powerOff) {
      powered = await this.ipmi
        .powerAction(id, key.organizationId, 'power_off')
        .then(() => 'off')
        .catch((e: Error) => `power off failed: ${e.message}`);
    }
    await this.log(key, 'API_TERMINATE', id, ip, { previousCustomerId: a.customerId, consolesEnded: ended, powered });
    return { terminated: true, consolesEnded: ended, power: powered };
  }

  /**
   * A one-time portal sign-in link for a billing client who is signed in to the billing system. Only portal users of
   * that very customer can be signed in this way, never staff; accounts with 2-step sign-in must log in themselves.
   */
  async sso(key: AuthenticatedKey, dto: { clientId: string; email: string; name?: string }, origin: string, ip?: string) {
    const customer = await this.prisma.customer.findFirst({ where: { organizationId: key.organizationId, externalRef: dto.clientId.trim(), isActive: true } });
    if (!customer) throw new NotFoundException('No active customer with this client id; create the service first');
    const email = dto.email.trim().toLowerCase();
    let user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, isActive: true, mfaEnabled: true, isSuperAdmin: true, memberships: { where: { organizationId: key.organizationId }, select: { role: true, customerId: true, isActive: true } } },
    });
    if (user) {
      const m = user.memberships[0];
      if (user.isSuperAdmin || !user.isActive || !m?.isActive || m.role !== OrgRole.CUSTOMER || m.customerId !== customer.id) {
        await this.log(key, 'API_SSO', customer.id, ip, { email }, 'failure');
        throw new ConflictException('This email belongs to another IronWatch account; sign-in links only work for portal users of this customer');
      }
      if (user.mfaEnabled) throw new ConflictException('This portal user has 2-step sign-in on; they need to sign in on the portal directly');
    } else {
      if (!key.createdById) throw new ConflictException('The API key has no owner to create portal users with');
      const [firstName, ...rest] = (dto.name ?? '').trim().split(/\s+/);
      const made = await this.customers.addPortalUser(customer.id, key.organizationId, { email, firstName: firstName || undefined, lastName: rest.join(' ') || undefined }, { sub: key.createdById, orgId: key.organizationId });
      user = { id: (made.user as { id: string }).id, isActive: true, mfaEnabled: false, isSuperAdmin: false, memberships: [] };
    }
    const token = randomBytes(32).toString('base64url');
    await this.prisma.portalSsoToken.create({
      data: { tokenHash: sha256(token), userId: user.id, organizationId: key.organizationId, apiKeyId: key.id, expiresAt: new Date(Date.now() + SSO_SECONDS * 1000) },
    });
    await this.log(key, 'API_SSO', customer.id, ip, { email });
    // The token travels in the #fragment: browsers never send it to a server or in a Referer header
    return { url: `${origin}/sso#${token}`, expiresInSeconds: SSO_SECONDS };
  }
}
