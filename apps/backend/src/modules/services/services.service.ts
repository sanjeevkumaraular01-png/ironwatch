import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ConsoleShareService } from '../console-share/console-share.service';

/** Who did it: a person (sub) or an API key; `label` is what the history shows. */
export interface ServiceActor {
  sub?: string;
  label: string;
}

export const SERVICE_TYPES = ['DEDICATED', 'COLOCATION', 'OTHER'] as const;
export const SERVICE_STATUSES = ['PENDING', 'ACTIVE', 'SUSPENDED', 'TERMINATED'] as const;

export interface ServiceInput {
  customerId?: string;
  type?: string;
  name?: string | null;
  status?: 'PENDING' | 'ACTIVE';
  externalRef?: string | null;
  assetIds?: string[];
  coloLocation?: string | null;
  coloRack?: string | null;
  coloUnits?: number | null;
  coloPowerKw?: number | null;
  price?: number | null;
  currency?: string | null;
  billingCycle?: string | null;
  notes?: string | null;
}

const INCLUDE = {
  customer: { select: { id: true, name: true, externalRef: true } },
  assets: { select: { id: true, hostname: true, ipAddress: true, status: true, suspendedAt: true }, orderBy: { hostname: 'asc' } },
} satisfies Prisma.ServiceInclude;

const trim = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);

/**
 * Orders / services: what each customer rents. Suspending or ending a service applies to all its servers
 * (customers keep looking, cannot power or open the console; ended = servers taken back) and is kept in its history.
 */
@Injectable()
export class ServicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly shares: ConsoleShareService,
  ) {}

  async list(orgId: string, q: { status?: string; customerId?: string; search?: string }) {
    const where: Prisma.ServiceWhereInput = {
      organizationId: orgId,
      ...(q.status && { status: q.status }),
      ...(q.customerId && { customerId: q.customerId }),
      ...(q.search?.trim() && {
        OR: [
          { name: { contains: q.search.trim(), mode: 'insensitive' } },
          { externalRef: { contains: q.search.trim(), mode: 'insensitive' } },
          { customer: { name: { contains: q.search.trim(), mode: 'insensitive' } } },
          { assets: { some: { OR: [{ hostname: { contains: q.search.trim(), mode: 'insensitive' } }, { ipAddress: { contains: q.search.trim() } }] } } },
          ...(/^#?\d+$/.test(q.search.trim()) ? [{ number: Number(q.search.trim().replace('#', '')) }] : []),
        ],
      }),
    };
    const [items, counts] = await Promise.all([
      this.prisma.service.findMany({ where, include: INCLUDE, orderBy: { number: 'desc' }, take: 500 }),
      this.prisma.service.groupBy({ by: ['status'], where: { organizationId: orgId }, _count: true }),
    ]);
    return { items, counts: Object.fromEntries(counts.map((c) => [c.status, c._count])) };
  }

  async get(id: string, orgId: string) {
    const s = await this.prisma.service.findFirst({ where: { id, organizationId: orgId }, include: { ...INCLUDE, events: { orderBy: { createdAt: 'desc' }, take: 100 } } });
    if (!s) throw new NotFoundException('Service not found');
    return s;
  }

  /** Servers must be in the organization and free (no customer, or this customer's and in no other open service). */
  private async checkServers(orgId: string, customerId: string, assetIds: string[], serviceId?: string) {
    if (!assetIds.length) return;
    const assets = await this.prisma.asset.findMany({
      where: { id: { in: assetIds }, organizationId: orgId },
      select: { id: true, hostname: true, customerId: true, service: { select: { id: true, number: true, status: true } } },
    });
    if (assets.length !== new Set(assetIds).size) throw new BadRequestException('Some servers were not found');
    for (const a of assets) {
      if (a.customerId && a.customerId !== customerId) throw new ConflictException(`${a.hostname} belongs to another customer`);
      if (a.service && a.service.id !== serviceId && a.service.status !== 'TERMINATED') throw new ConflictException(`${a.hostname} is already in service #${a.service.number}`);
    }
  }

  async create(orgId: string, dto: ServiceInput & { customerId: string }, actor: ServiceActor) {
    const customer = await this.prisma.customer.findFirst({ where: { id: dto.customerId, organizationId: orgId } });
    if (!customer) throw new BadRequestException('Customer not found');
    const assetIds = [...new Set(dto.assetIds ?? [])];
    await this.checkServers(orgId, customer.id, assetIds);
    const type = (SERVICE_TYPES as readonly string[]).includes(dto.type ?? '') ? dto.type! : 'DEDICATED';
    const status = dto.status === 'PENDING' ? 'PENDING' : 'ACTIVE';

    for (let attempt = 0; attempt < 5; attempt++) {
      const last = await this.prisma.service.aggregate({ where: { organizationId: orgId }, _max: { number: true } });
      try {
        const s = await this.prisma.$transaction(async (tx) => {
          const created = await tx.service.create({
            data: {
              organizationId: orgId,
              number: (last._max.number ?? 0) + 1,
              customerId: customer.id,
              type,
              status,
              ...this.fields(dto),
              events: { create: { action: 'CREATED', actor: actor.label, note: assetIds.length ? `${assetIds.length} server${assetIds.length === 1 ? '' : 's'}` : null } },
            },
          });
          if (assetIds.length) await tx.asset.updateMany({ where: { id: { in: assetIds } }, data: { serviceId: created.id, customerId: customer.id, suspendedAt: null, suspendReason: null } });
          return created;
        });
        await this.audit.log({ orgId, userId: actor.sub, action: 'SERVICE_CREATE', resource: 'service', resourceId: s.id, newValue: { number: s.number, customer: customer.name, servers: assetIds.length } });
        return this.get(s.id, orgId);
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        throw e;
      }
    }
    throw new ConflictException('Could not number the service; try again');
  }

  async update(id: string, orgId: string, dto: ServiceInput, actor: ServiceActor) {
    const s = await this.get(id, orgId);
    await this.prisma.service.update({ where: { id }, data: { ...this.fields(dto), events: { create: { action: 'UPDATED', actor: actor.label } } } });
    await this.audit.log({ orgId, userId: actor.sub, action: 'SERVICE_UPDATE', resource: 'service', resourceId: id, newValue: { ...dto, number: s.number } });
    return this.get(id, orgId);
  }

  /** Replaces the servers of a service. Servers taken out go back to having no customer. */
  async setServers(id: string, orgId: string, assetIds: string[], actor: ServiceActor) {
    const s = await this.get(id, orgId);
    if (s.status === 'TERMINATED') throw new ConflictException('The service has ended');
    const wanted = [...new Set(assetIds)];
    await this.checkServers(orgId, s.customerId, wanted, id);
    const removed = s.assets.filter((a) => !wanted.includes(a.id)).map((a) => a.id);
    const added = wanted.filter((a) => !s.assets.some((x) => x.id === a));
    const suspended = s.status === 'SUSPENDED';
    await this.prisma.$transaction([
      this.prisma.asset.updateMany({ where: { id: { in: removed } }, data: { serviceId: null, customerId: null, suspendedAt: null, suspendReason: null } }),
      this.prisma.asset.updateMany({
        where: { id: { in: added } },
        data: { serviceId: id, customerId: s.customerId, suspendedAt: suspended ? new Date() : null, suspendReason: suspended ? s.suspendReason : null },
      }),
      this.prisma.serviceEvent.create({ data: { serviceId: id, action: 'SERVERS_CHANGED', actor: actor.label, note: `+${added.length} / −${removed.length}` } }),
    ]);
    for (const a of removed) await this.shares.endForAsset(a, 'The server left the service');
    await this.audit.log({ orgId, userId: actor.sub, action: 'SERVICE_SERVERS', resource: 'service', resourceId: id, newValue: { added: added.length, removed: removed.length } });
    return this.get(id, orgId);
  }

  async suspend(id: string, orgId: string, reason: string | undefined, actor: ServiceActor) {
    const s = await this.get(id, orgId);
    if (s.status === 'TERMINATED') throw new ConflictException('The service has ended');
    const why = reason?.trim().slice(0, 200) || 'Suspended';
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.service.update({ where: { id }, data: { status: 'SUSPENDED', suspendedAt: now, suspendReason: why, events: { create: { action: 'SUSPENDED', actor: actor.label, note: why } } } }),
      this.prisma.asset.updateMany({ where: { serviceId: id }, data: { suspendedAt: now, suspendReason: why } }),
    ]);
    let ended = 0;
    for (const a of s.assets) ended += await this.shares.endForAsset(a.id, 'The server was suspended');
    await this.audit.log({ orgId, userId: actor.sub, action: 'SERVICE_SUSPEND', resource: 'service', resourceId: id, newValue: { number: s.number, reason: why } });
    return { ...(await this.get(id, orgId)), consolesEnded: ended };
  }

  async unsuspend(id: string, orgId: string, actor: ServiceActor) {
    const s = await this.get(id, orgId);
    if (s.status === 'TERMINATED') throw new ConflictException('The service has ended');
    await this.prisma.$transaction([
      this.prisma.service.update({ where: { id }, data: { status: 'ACTIVE', suspendedAt: null, suspendReason: null, events: { create: { action: s.status === 'PENDING' ? 'ACTIVATED' : 'UNSUSPENDED', actor: actor.label } } } }),
      this.prisma.asset.updateMany({ where: { serviceId: id }, data: { suspendedAt: null, suspendReason: null } }),
    ]);
    await this.audit.log({ orgId, userId: actor.sub, action: s.status === 'PENDING' ? 'SERVICE_ACTIVATE' : 'SERVICE_UNSUSPEND', resource: 'service', resourceId: id, newValue: { number: s.number } });
    return this.get(id, orgId);
  }

  /** Ends the service: its servers are taken back from the customer. The record and history stay. */
  async terminate(id: string, orgId: string, note: string | undefined, actor: ServiceActor) {
    const s = await this.get(id, orgId);
    if (s.status === 'TERMINATED') return s;
    await this.prisma.$transaction([
      this.prisma.service.update({ where: { id }, data: { status: 'TERMINATED', terminatedAt: new Date(), events: { create: { action: 'TERMINATED', actor: actor.label, note: note?.trim() || null } } } }),
      this.prisma.asset.updateMany({ where: { serviceId: id }, data: { serviceId: null, customerId: null, suspendedAt: null, suspendReason: null } }),
    ]);
    for (const a of s.assets) await this.shares.endForAsset(a.id, 'The service ended');
    await this.audit.log({ orgId, userId: actor.sub, action: 'SERVICE_TERMINATE', resource: 'service', resourceId: id, newValue: { number: s.number, servers: s.assets.length } });
    return this.get(id, orgId);
  }

  // ── Billing system (WHMCS) ─────────────────────────────────────────

  /** After the billing system gave a server to a customer: the service with that billing id, or the server's, or a new one. */
  async fromBilling(orgId: string, customerId: string, assetId: string, ref: string | undefined, actor: ServiceActor) {
    const asset = await this.prisma.asset.findUniqueOrThrow({ where: { id: assetId }, select: { serviceId: true, service: { select: { status: true } } } });
    let service = ref ? await this.prisma.service.findFirst({ where: { organizationId: orgId, externalRef: ref, status: { not: 'TERMINATED' } } }) : null;
    if (!service && asset.serviceId && asset.service?.status !== 'TERMINATED') service = await this.prisma.service.findUnique({ where: { id: asset.serviceId } });
    if (service && service.customerId !== customerId) throw new ConflictException('That billing service belongs to another customer');
    if (!service) {
      const s = await this.create(orgId, { customerId, type: 'DEDICATED', externalRef: ref ?? null, assetIds: [assetId] }, actor);
      return s.id;
    }
    await this.prisma.asset.update({ where: { id: assetId }, data: { serviceId: service.id } });
    if (ref && !service.externalRef) await this.prisma.service.update({ where: { id: service.id }, data: { externalRef: ref } });
    if (service.status !== 'ACTIVE') await this.unsuspend(service.id, orgId, actor);
    else await this.prisma.serviceEvent.create({ data: { serviceId: service.id, action: 'ACTIVATED', actor: actor.label } });
    return service.id;
  }

  private fields(d: ServiceInput) {
    return {
      name: trim(d.name),
      externalRef: trim(d.externalRef),
      coloLocation: trim(d.coloLocation),
      coloRack: trim(d.coloRack),
      notes: trim(d.notes),
      currency: trim(d.currency) ?? undefined,
      billingCycle: trim(d.billingCycle),
      ...(d.coloUnits !== undefined && { coloUnits: d.coloUnits }),
      ...(d.coloPowerKw !== undefined && { coloPowerKw: d.coloPowerKw }),
      ...(d.price !== undefined && { price: d.price }),
    };
  }
}
