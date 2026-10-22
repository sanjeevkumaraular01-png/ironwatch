import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access/access.service';
import { AuditService } from '../audit/audit.service';
import { Cidr, cidrText, contains, nextFree, overlaps, parseCidr, toInt, toIp, usableRange } from './ipv4';

type Actor = { sub: string };
export interface SubnetInput {
  cidr?: string;
  name?: string | null;
  vlan?: number | null;
  gateway?: string | null;
  purpose?: string | null;
  location?: string | null;
  notes?: string | null;
}

const blank = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);

/**
 * IP address management: IPv4 blocks, which address belongs to which server or customer, and what is free.
 * Addresses already typed on servers (IP and BMC address) are shown too, so nothing is handed out twice.
 */
@Injectable()
export class IpamService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  private servers(orgId: string) {
    return this.prisma.asset.findMany({ where: { organizationId: orgId }, select: { id: true, hostname: true, ipAddress: true, ipmiAddress: true } });
  }

  /** Server addresses inside a block: ip → servers using it (as IP or BMC address). */
  private seen(c: Cidr, servers: Array<{ id: string; hostname: string | null; ipAddress: string | null; ipmiAddress: string | null }>) {
    const out = new Map<number, Array<{ id: string; hostname: string | null; role: 'ip' | 'bmc' }>>();
    for (const s of servers) {
      for (const [addr, role] of [
        [s.ipAddress, 'ip'],
        [s.ipmiAddress, 'bmc'],
      ] as const) {
        const n = addr ? toInt(addr) : null;
        if (n !== null && contains(c, n)) out.set(n, [...(out.get(n) ?? []), { id: s.id, hostname: s.hostname, role }]);
      }
    }
    return out;
  }

  private async own(id: string, orgId: string) {
    const s = await this.prisma.subnet.findFirst({ where: { id, organizationId: orgId } });
    if (!s) throw new NotFoundException('Subnet not found');
    return { ...s, block: parseCidr(s.cidr)! };
  }

  async list(orgId: string) {
    await this.access.assertUnrestricted();
    const [subnets, servers] = await Promise.all([
      this.prisma.subnet.findMany({ where: { organizationId: orgId }, include: { allocations: { select: { address: true, status: true } } } }),
      this.servers(orgId),
    ]);
    return subnets
      .map((s) => {
        const c = parseCidr(s.cidr)!;
        const { count } = usableRange(c);
        const recorded = new Set(s.allocations.map((a) => toInt(a.address)));
        const seenOnly = [...this.seen(c, servers).keys()].filter((n) => !recorded.has(n)).length;
        const assigned = s.allocations.filter((a) => a.status === 'ASSIGNED').length;
        const reserved = s.allocations.filter((a) => a.status === 'RESERVED').length;
        const used = assigned + reserved + seenOnly + (s.gateway ? 1 : 0);
        const { allocations, ...rest } = s;
        return { ...rest, usable: count, assigned, reserved, seenOnly, free: Math.max(0, count - used), percent: Math.round((Math.min(used, count) / count) * 1000) / 10 };
      })
      .sort((a, b) => (toInt(a.cidr.split('/')[0]) ?? 0) - (toInt(b.cidr.split('/')[0]) ?? 0));
  }

  /** The block address by address (for /22 and smaller), with who uses what and any double use. */
  async get(id: string, orgId: string) {
    await this.access.assertUnrestricted();
    const s = await this.own(id, orgId);
    const [allocations, servers] = await Promise.all([
      this.prisma.subnet.findUniqueOrThrow({ where: { id } }).allocations({ include: { asset: { select: { id: true, hostname: true } } }, orderBy: { createdAt: 'asc' } }),
      this.servers(orgId),
    ]);
    const customers = await this.prisma.customer.findMany({ where: { organizationId: orgId, id: { in: allocations.map((a) => a.customerId).filter((x): x is string => !!x) } }, select: { id: true, name: true } });
    const customerName = new Map(customers.map((c) => [c.id, c.name]));
    const seen = this.seen(s.block, servers);
    const byAddr = new Map(allocations.map((a) => [toInt(a.address)!, a]));
    const range = usableRange(s.block);
    const gw = s.gateway ? toInt(s.gateway) : null;

    const conflicts: Array<{ address: string; reason: string }> = [];
    for (const [n, users] of seen) {
      if (users.length > 1) conflicts.push({ address: toIp(n), reason: `used by ${users.map((u) => `${u.hostname ?? 'a server'} (${u.role === 'bmc' ? 'BMC' : 'IP'})`).join(' and ')}` });
      const a = byAddr.get(n);
      if (a?.assetId && users.some((u) => u.id !== a.assetId)) conflicts.push({ address: toIp(n), reason: `given to ${a.asset?.hostname ?? 'another server'} but set on ${users.filter((u) => u.id !== a.assetId).map((u) => u.hostname).join(', ')}` });
      if (gw === n) conflicts.push({ address: toIp(n), reason: `is the gateway but set on ${users.map((u) => u.hostname).join(', ')}` });
    }

    // Address grid only for blocks up to 1024 addresses; larger blocks list what is used
    const grid =
      s.block.size <= 1024
        ? Array.from({ length: s.block.size }, (_, i) => {
            const n = s.block.network + i;
            const a = byAddr.get(n);
            const users = seen.get(n);
            const state =
              n < range.first || n > range.last ? (n === s.block.network ? 'network' : 'broadcast') : n === gw ? 'gateway' : a ? (a.status === 'RESERVED' ? 'reserved' : 'assigned') : users ? 'seen' : 'free';
            return { address: toIp(n), state, label: a?.asset?.hostname ?? (a?.customerId ? customerName.get(a.customerId) : null) ?? a?.description ?? users?.[0]?.hostname ?? null };
          })
        : null;

    return {
      ...s,
      block: undefined,
      usable: range.count,
      firstUsable: toIp(range.first),
      lastUsable: toIp(range.last),
      allocations: allocations.map((a) => ({ id: a.id, address: a.address, status: a.status, description: a.description, asset: a.asset, customer: a.customerId ? { id: a.customerId, name: customerName.get(a.customerId) ?? null } : null, createdAt: a.createdAt })).sort((x, y) => toInt(x.address)! - toInt(y.address)!),
      seenOnly: [...seen].filter(([n]) => !byAddr.has(n)).map(([n, users]) => ({ address: toIp(n), servers: users })),
      conflicts,
      grid,
      nextFree: this.firstFree(s.block, byAddr, seen, gw),
    };
  }

  private firstFree(c: Cidr, byAddr: Map<number, unknown>, seen: Map<number, unknown>, gw: number | null) {
    const taken = new Set<number>([...byAddr.keys(), ...seen.keys(), ...(gw !== null ? [gw] : [])]);
    const n = nextFree(c, taken);
    return n === null ? null : toIp(n);
  }

  async create(orgId: string, dto: SubnetInput & { cidr: string }, actor: Actor) {
    await this.access.assertUnrestricted();
    const c = parseCidr(dto.cidr);
    if (!c) throw new BadRequestException('Write the block like 163.227.190.0/24 (prefix /8 to /32)');
    const existing = await this.prisma.subnet.findMany({ where: { organizationId: orgId }, select: { cidr: true } });
    const clash = existing.find((e) => overlaps(parseCidr(e.cidr)!, c));
    if (clash) throw new ConflictException(`Overlaps ${clash.cidr}, which is already managed`);
    this.checkGateway(c, dto.gateway);
    const s = await this.prisma.subnet.create({ data: { organizationId: orgId, cidr: cidrText(c), ...this.fields(dto) } });
    await this.audit.log({ orgId, userId: actor.sub, action: 'SUBNET_CREATE', resource: 'subnet', resourceId: s.id, newValue: { cidr: s.cidr } });
    return s;
  }

  async update(id: string, orgId: string, dto: SubnetInput, actor: Actor) {
    await this.access.assertUnrestricted();
    const s = await this.own(id, orgId);
    if (dto.gateway !== undefined) this.checkGateway(s.block, dto.gateway);
    if (dto.gateway && (await this.prisma.ipAllocation.findFirst({ where: { subnetId: id, address: dto.gateway.trim() } }))) throw new ConflictException('That address is already given out');
    const u = await this.prisma.subnet.update({ where: { id }, data: this.fields(dto) });
    await this.audit.log({ orgId, userId: actor.sub, action: 'SUBNET_UPDATE', resource: 'subnet', resourceId: id, newValue: { ...dto } });
    return u;
  }

  async remove(id: string, orgId: string, actor: Actor) {
    await this.access.assertUnrestricted();
    const s = await this.own(id, orgId);
    await this.prisma.subnet.delete({ where: { id } });
    await this.audit.log({ orgId, userId: actor.sub, action: 'SUBNET_DELETE', resource: 'subnet', resourceId: id, oldValue: { cidr: s.cidr } });
    return { deleted: true };
  }

  /** Gives an address (or the first free one) to a server and/or customer, or holds it back. */
  async allocate(id: string, orgId: string, dto: { address?: string; assetId?: string; customerId?: string; status?: 'ASSIGNED' | 'RESERVED'; description?: string }, actor: Actor) {
    await this.access.assertUnrestricted();
    const s = await this.own(id, orgId);
    const servers = await this.servers(orgId);
    const existing = await this.prisma.ipAllocation.findMany({ where: { subnetId: id }, select: { address: true } });
    const byAddr = new Map(existing.map((e) => [toInt(e.address)!, true]));
    const gw = s.gateway ? toInt(s.gateway) : null;
    const seen = this.seen(s.block, servers);

    let n: number | null;
    if (dto.address) {
      n = toInt(dto.address);
      const r = usableRange(s.block);
      if (n === null || n < r.first || n > r.last) throw new BadRequestException(`${dto.address} is not a usable address of ${s.cidr}`);
      if (n === gw) throw new ConflictException('That is the gateway');
      if (byAddr.has(n)) throw new ConflictException('That address is already given out');
      const users = seen.get(n) ?? [];
      if (users.some((u) => u.id !== dto.assetId)) throw new ConflictException(`That address is set on ${users.map((u) => u.hostname).join(', ')}`);
    } else {
      n = nextFree(s.block, new Set([...byAddr.keys(), ...seen.keys(), ...(gw !== null ? [gw] : [])]));
      if (n === null) throw new ConflictException('No free address left in this block');
    }
    if (dto.assetId && !(await this.prisma.asset.findFirst({ where: { id: dto.assetId, organizationId: orgId }, select: { id: true } }))) throw new BadRequestException('Server not found');
    if (dto.customerId && !(await this.prisma.customer.findFirst({ where: { id: dto.customerId, organizationId: orgId }, select: { id: true } }))) throw new BadRequestException('Customer not found');

    try {
      const a = await this.prisma.ipAllocation.create({
        data: {
          organizationId: orgId,
          subnetId: id,
          address: toIp(n),
          status: dto.status === 'RESERVED' ? 'RESERVED' : 'ASSIGNED',
          assetId: dto.assetId || null,
          customerId: dto.customerId || null,
          description: dto.description?.trim() || null,
        },
      });
      await this.audit.log({ orgId, userId: actor.sub, action: 'IP_ALLOCATE', resource: dto.assetId ? 'asset' : 'subnet', resourceId: dto.assetId ?? id, newValue: { address: a.address, status: a.status, customerId: a.customerId } });
      return a;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('That address was just given out; try again');
      throw e;
    }
  }

  async release(id: string, allocationId: string, orgId: string, actor: Actor) {
    await this.access.assertUnrestricted();
    const a = await this.prisma.ipAllocation.findFirst({ where: { id: allocationId, subnetId: id, organizationId: orgId } });
    if (!a) throw new NotFoundException('Address not found');
    await this.prisma.ipAllocation.delete({ where: { id: a.id } });
    await this.audit.log({ orgId, userId: actor.sub, action: 'IP_RELEASE', resource: a.assetId ? 'asset' : 'subnet', resourceId: a.assetId ?? id, oldValue: { address: a.address } });
    return { released: true };
  }

  /** Records the addresses already set on servers in this block, each to its server. Double-used ones are left out. */
  async recordSeen(id: string, orgId: string, actor: Actor) {
    await this.access.assertUnrestricted();
    const s = await this.own(id, orgId);
    const servers = await this.servers(orgId);
    const existing = new Set((await this.prisma.ipAllocation.findMany({ where: { subnetId: id }, select: { address: true } })).map((e) => e.address));
    const gw = s.gateway ? toInt(s.gateway) : null;
    const rows = [...this.seen(s.block, servers)]
      .filter(([n, users]) => users.length === 1 && n !== gw && !existing.has(toIp(n)))
      .map(([n, users]) => ({ organizationId: orgId, subnetId: id, address: toIp(n), status: 'ASSIGNED', assetId: users[0].id, description: users[0].role === 'bmc' ? 'BMC' : null }));
    const r = await this.prisma.ipAllocation.createMany({ data: rows, skipDuplicates: true });
    await this.audit.log({ orgId, userId: actor.sub, action: 'IP_RECORD_SEEN', resource: 'subnet', resourceId: id, newValue: { count: r.count } });
    return { recorded: r.count };
  }

  /** Addresses given to one server (for its page). */
  async forAsset(assetId: string, orgId: string) {
    const asset = await this.prisma.asset.findFirst({ where: { id: assetId, organizationId: orgId }, select: { id: true, customerId: true, datacenter: true, rack: true, tags: true, suspendedAt: true } });
    if (!asset) throw new NotFoundException('Asset not found');
    await this.access.assertVisible(asset);
    const rows = await this.prisma.ipAllocation.findMany({ where: { assetId, organizationId: orgId }, include: { subnet: { select: { id: true, cidr: true, gateway: true, vlan: true, name: true } } } });
    return rows.map((r) => ({ id: r.id, address: r.address, status: r.status, description: r.description, subnet: r.subnet, prefix: Number(r.subnet.cidr.split('/')[1]) })).sort((a, b) => toInt(a.address)! - toInt(b.address)!);
  }

  private checkGateway(c: Cidr, gateway: string | null | undefined) {
    if (!gateway?.trim()) return;
    const n = toInt(gateway);
    const r = usableRange(c);
    if (n === null || n < r.first || n > r.last) throw new BadRequestException(`Gateway must be a usable address of ${cidrText(c)}`);
  }

  private fields(d: SubnetInput) {
    return {
      name: blank(d.name),
      gateway: blank(d.gateway),
      purpose: blank(d.purpose),
      location: blank(d.location),
      notes: blank(d.notes),
      ...(d.vlan !== undefined && { vlan: d.vlan }),
    };
  }
}
