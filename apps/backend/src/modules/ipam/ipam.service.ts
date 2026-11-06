import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, Interval, Timeout } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access/access.service';
import { Tracked } from '../../common/ops/ops-registry';
import { AgentTunnelService } from '../agents/agent-tunnel.service';
import { AuditService } from '../audit/audit.service';
import type { HwInventory } from '../inventory/inventory.normalizer';
import { Cidr, cidrText, contains, nextFree, overlaps, parseCidr, toInt, toIp, usableRange } from './ipv4';
import { fromAgentArp, NeighborEntry } from './neighbors';

/** An ARP entry older than this no longer counts as "in use" (it stays on record for the history) */
const NEIGHBOR_FRESH_MS = 7 * 86_400_000;
const NEIGHBOR_KEEP_DAYS = 30;

type Neighbor = { address: string; mac: string; source: string; sourceId: string; sourceName: string | null; interface: string | null; vlan: number | null; lastSeenAt: Date };
type ServerRef = { id: string; hostname: string | null };

type Actor = { sub: string };
export interface SubnetInput {
  cidr?: string;
  name?: string | null;
  vlan?: number | null;
  gateway?: string | null;
  purpose?: string | null;
  location?: string | null;
  notes?: string | null;
  scanEnabled?: boolean;
  scanEveryHours?: number;
  autoImport?: boolean;
}

const blank = (v: string | null | undefined) => (v === undefined ? undefined : v?.trim() || null);

/**
 * IP address management: IPv4 blocks, which address belongs to which server or customer, and what is free.
 * Addresses already typed on servers (IP and BMC address) are recorded automatically, so nothing is handed
 * out twice; ARP tables from switches and DC agents show what answers on the network with no server in IronWatch.
 */
@Injectable()
export class IpamService {
  private readonly logger = new Logger(IpamService.name);
  private recording = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly tunnel: AgentTunnelService,
  ) {}

  private servers(orgId: string) {
    return this.prisma.asset.findMany({ where: { organizationId: orgId }, select: { id: true, hostname: true, ipAddress: true, ipmiAddress: true } });
  }

  /** ARP entries of the organization seen in the last week. */
  private neighbors(orgId: string): Promise<Neighbor[]> {
    return this.prisma.ipNeighbor.findMany({
      where: { organizationId: orgId, lastSeenAt: { gte: new Date(Date.now() - NEIGHBOR_FRESH_MS) } },
      select: { address: true, mac: true, source: true, sourceId: true, sourceName: true, interface: true, vlan: true, lastSeenAt: true },
    });
  }

  /** MAC → server (its own MAC, or one of its network cards from the hardware inventory). */
  private async serverMacs(orgId: string): Promise<Map<string, ServerRef>> {
    const rows = await this.prisma.asset.findMany({
      where: { organizationId: orgId, assetType: { notIn: ['SWITCH', 'PDU', 'UPS'] } },
      select: { id: true, hostname: true, macAddress: true, hardwareInventory: { select: { data: true } } },
    });
    const out = new Map<string, ServerRef>();
    for (const r of rows) {
      for (const m of [r.macAddress, ...((r.hardwareInventory?.data as Partial<HwInventory> | undefined)?.network ?? []).map((n) => n.mac)]) {
        const mac = m?.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
        if (mac?.length === 12) out.set(mac.match(/../g)!.join(':'), { id: r.id, hostname: r.hostname });
      }
    }
    return out;
  }

  /** The ARP entries inside a block, by address. */
  private activeIn(c: Cidr, rows: Neighbor[]) {
    const out = new Map<number, Neighbor[]>();
    for (const r of rows) {
      const n = toInt(r.address);
      if (n !== null && contains(c, n)) out.set(n, [...(out.get(n) ?? []), r]);
    }
    return out;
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
    const [subnets, servers, neigh] = await Promise.all([
      this.prisma.subnet.findMany({ where: { organizationId: orgId }, include: { allocations: { select: { address: true, status: true } } } }),
      this.servers(orgId),
      this.neighbors(orgId),
    ]);
    return subnets
      .map((s) => {
        const c = parseCidr(s.cidr)!;
        const { count } = usableRange(c);
        const gw = s.gateway ? toInt(s.gateway) : null;
        const recorded = new Set(s.allocations.map((a) => toInt(a.address)));
        const seen = this.seen(c, servers);
        const seenOnly = [...seen.keys()].filter((n) => !recorded.has(n)).length;
        // Answers on the network (ARP) but is neither recorded nor set on a server: an unknown device
        const unknown = [...this.activeIn(c, neigh).keys()].filter((n) => !recorded.has(n) && !seen.has(n) && n !== gw).length;
        const assigned = s.allocations.filter((a) => a.status === 'ASSIGNED').length;
        const reserved = s.allocations.filter((a) => a.status === 'RESERVED').length;
        const used = assigned + reserved + seenOnly + unknown + (s.gateway ? 1 : 0);
        const { allocations, ...rest } = s;
        return { ...rest, usable: count, assigned, reserved, seenOnly, unknown, free: Math.max(0, count - used), percent: Math.round((Math.min(used, count) / count) * 1000) / 10 };
      })
      .sort((a, b) => (toInt(a.cidr.split('/')[0]) ?? 0) - (toInt(b.cidr.split('/')[0]) ?? 0));
  }

  /** The block address by address (for /22 and smaller), with who uses what and any double use. */
  async get(id: string, orgId: string) {
    await this.access.assertUnrestricted();
    const s = await this.own(id, orgId);
    const [allocations, servers, neigh, macs] = await Promise.all([
      this.prisma.subnet.findUniqueOrThrow({ where: { id } }).allocations({ include: { asset: { select: { id: true, hostname: true } } }, orderBy: { createdAt: 'asc' } }),
      this.servers(orgId),
      this.neighbors(orgId),
      this.serverMacs(orgId),
    ]);
    const active = this.activeIn(s.block, neigh);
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
    // The network card of another server answers on an address that belongs to this one
    for (const [n, rows] of active) {
      const a = byAddr.get(n);
      const ownerId = a?.assetId ?? seen.get(n)?.[0]?.id ?? null;
      if (!ownerId) continue;
      const other = rows.find((r) => macs.get(r.mac) && macs.get(r.mac)!.id !== ownerId);
      if (other) conflicts.push({ address: toIp(n), reason: `answers from the network card ${other.mac} of ${macs.get(other.mac)!.hostname ?? 'another server'} though it belongs to ${a?.asset?.hostname ?? seen.get(n)?.[0]?.hostname ?? 'another server'}` });
    }

    // Address grid only for blocks up to 1024 addresses; larger blocks list what is used
    const grid =
      s.block.size <= 1024
        ? Array.from({ length: s.block.size }, (_, i) => {
            const n = s.block.network + i;
            const a = byAddr.get(n);
            const users = seen.get(n);
            const arp = active.get(n);
            const state =
              n < range.first || n > range.last ? (n === s.block.network ? 'network' : 'broadcast') : n === gw ? 'gateway' : a ? (a.status === 'RESERVED' ? 'reserved' : 'assigned') : users ? 'seen' : arp ? 'active' : 'free';
            return { address: toIp(n), state, label: a?.asset?.hostname ?? (a?.customerId ? customerName.get(a.customerId) : null) ?? a?.description ?? users?.[0]?.hostname ?? (arp ? (macs.get(arp[0].mac)?.hostname ?? arp[0].mac) : null) };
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
      nextFree: this.firstFree(s.block, byAddr, seen, gw, active),
      // Who answers on the network (ARP), newest address order; a MAC is matched to a server where its cards are known
      neighbors: [...active]
        .sort(([x], [y]) => x - y)
        .map(([n, rows]) => {
          const byMac = new Map<string, Neighbor[]>();
          for (const r of rows) byMac.set(r.mac, [...(byMac.get(r.mac) ?? []), r]);
          const a = byAddr.get(n);
          return {
            address: toIp(n),
            recorded: a ? { status: a.status, asset: a.asset, customer: a.customerId ? customerName.get(a.customerId) ?? null : null, description: a.description } : null,
            onServers: seen.get(n) ?? [],
            macs: [...byMac].map(([mac, rs]) => ({
              mac,
              server: macs.get(mac) ?? null,
              lastSeenAt: new Date(Math.max(...rs.map((r) => r.lastSeenAt.getTime()))),
              sources: rs.map((r) => ({ kind: r.source, name: r.sourceName, interface: r.interface, vlan: r.vlan, lastSeenAt: r.lastSeenAt })),
            })),
          };
        }),
    };
  }

  private firstFree(c: Cidr, byAddr: Map<number, unknown>, seen: Map<number, unknown>, gw: number | null, active: Map<number, unknown> = new Map()) {
    const taken = new Set<number>([...byAddr.keys(), ...seen.keys(), ...active.keys(), ...(gw !== null ? [gw] : [])]);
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
    const [servers, neigh, macs] = await Promise.all([this.servers(orgId), this.neighbors(orgId), this.serverMacs(orgId)]);
    const existing = await this.prisma.ipAllocation.findMany({ where: { subnetId: id }, select: { address: true } });
    const byAddr = new Map(existing.map((e) => [toInt(e.address)!, true]));
    const gw = s.gateway ? toInt(s.gateway) : null;
    const seen = this.seen(s.block, servers);
    const active = this.activeIn(s.block, neigh);

    let n: number | null;
    if (dto.address) {
      n = toInt(dto.address);
      const r = usableRange(s.block);
      if (n === null || n < r.first || n > r.last) throw new BadRequestException(`${dto.address} is not a usable address of ${s.cidr}`);
      if (n === gw) throw new ConflictException('That is the gateway');
      if (byAddr.has(n)) throw new ConflictException('That address is already given out');
      const users = seen.get(n) ?? [];
      if (users.some((u) => u.id !== dto.assetId)) throw new ConflictException(`That address is set on ${users.map((u) => u.hostname).join(', ')}`);
      // Something answers on it that is not the server it is being given to
      const arp = active.get(n) ?? [];
      if (!users.length && arp.length && !arp.some((r) => macs.get(r.mac)?.id === dto.assetId)) {
        const who = macs.get(arp[0].mac)?.hostname;
        throw new ConflictException(`${toIp(n)} answers on the network from ${who ? `${who} (${arp[0].mac})` : `MAC ${arp[0].mac}, an unknown device`}`);
      }
    } else {
      n = nextFree(s.block, new Set([...byAddr.keys(), ...seen.keys(), ...active.keys(), ...(gw !== null ? [gw] : [])]));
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
      .map(([n, users]) => ({ organizationId: orgId, subnetId: id, address: toIp(n), status: 'ASSIGNED', assetId: users[0].id, description: users[0].role === 'bmc' ? 'BMC' : null, auto: true }));
    const r = await this.prisma.ipAllocation.createMany({ data: rows, skipDuplicates: true });
    await this.audit.log({ orgId, userId: actor.sub, action: 'IP_RECORD_SEEN', resource: 'subnet', resourceId: id, newValue: { count: r.count } });
    return { recorded: r.count };
  }

  // ── Automatic bookkeeping ──────────────────────────────────────────────────

  @Timeout(45_000)
  autoRecordSoon() {
    return this.autoRecord();
  }

  /**
   * Every block: an address set on exactly one server (IP or BMC) and not recorded is recorded to that server;
   * an address recorded this way whose server no longer has it is released. Hand-recorded addresses are never
   * touched, and an address two servers claim is left for a person (it shows as a conflict).
   */
  @Interval(10 * 60_000)
  @Tracked('IP addresses: record addresses set on servers', 'every 10 min')
  async autoRecord() {
    if (this.recording) return;
    this.recording = true;
    try {
      const subnets = await this.prisma.subnet.findMany({ include: { allocations: { select: { id: true, address: true, assetId: true, auto: true } } } });
      const serversByOrg = new Map<string, Awaited<ReturnType<IpamService['servers']>>>();
      let recorded = 0;
      let released = 0;
      for (const s of subnets) {
        const c = parseCidr(s.cidr);
        if (!c) continue;
        let servers = serversByOrg.get(s.organizationId);
        if (!servers) serversByOrg.set(s.organizationId, (servers = await this.servers(s.organizationId)));
        const seen = this.seen(c, servers);
        const gw = s.gateway ? toInt(s.gateway) : null;
        const existing = new Set(s.allocations.map((a) => toInt(a.address)));
        const rows = [...seen]
          .filter(([n, users]) => users.length === 1 && n !== gw && !existing.has(n))
          .map(([n, users]) => ({ organizationId: s.organizationId, subnetId: s.id, address: toIp(n), status: 'ASSIGNED', assetId: users[0].id, description: users[0].role === 'bmc' ? 'BMC' : null, auto: true }));
        if (rows.length) recorded += (await this.prisma.ipAllocation.createMany({ data: rows, skipDuplicates: true })).count;
        const stale = s.allocations.filter((a) => a.auto && !(seen.get(toInt(a.address)!) ?? []).some((u) => u.id === a.assetId)).map((a) => a.id);
        if (stale.length) released += (await this.prisma.ipAllocation.deleteMany({ where: { id: { in: stale } } })).count;
      }
      if (recorded || released) this.logger.log(`IP addresses: ${recorded} recorded from servers, ${released} released (the server no longer has the address)`);
      return { recorded, released };
    } finally {
      this.recording = false;
    }
  }

  /** Stores what one source (a switch's ARP table, a DC agent's ARP cache) sees right now. */
  async storeNeighbors(orgId: string, source: 'switch' | 'agent', sourceId: string, sourceName: string | null, entries: NeighborEntry[]) {
    const now = new Date();
    const unique = new Map<string, NeighborEntry>();
    for (const e of entries) unique.set(`${e.address} ${e.mac}`, e);
    const rows = [...unique.values()];
    for (let i = 0; i < rows.length; i += 200) {
      await this.prisma.$transaction(
        rows.slice(i, i + 200).map((e) =>
          this.prisma.ipNeighbor.upsert({
            where: { organizationId_address_mac_source_sourceId: { organizationId: orgId, address: e.address, mac: e.mac, source, sourceId } },
            create: { organizationId: orgId, address: e.address, mac: e.mac, source, sourceId, sourceName, interface: e.interface, vlan: e.vlan, firstSeenAt: now, lastSeenAt: now },
            update: { sourceName, interface: e.interface, vlan: e.vlan, lastSeenAt: now },
          }),
        ),
      );
    }
    return rows.length;
  }

  /** Every connected DC agent (1.3+) reports the ARP cache of its machine for its networks. */
  @Interval(5 * 60_000)
  @Tracked('IP addresses: ARP caches of DC agents', 'every 5 min')
  async pollAgentArp() {
    for (const a of this.tunnel.online()) {
      try {
        const entries = await this.tunnel.readArp(a.agentId);
        if (entries === null) continue; // offline, or an agent before 1.3
        await this.storeNeighbors(a.orgId, 'agent', a.agentId, a.name, fromAgentArp(entries));
      } catch (e) {
        this.logger.warn(`ARP from DC agent "${a.name}": ${e instanceof Error ? e.message : e}`);
      }
    }
  }

  @Cron('0 50 3 * * *')
  @Tracked('IP addresses: forget ARP entries after 30 days', 'daily')
  async pruneNeighbors() {
    await this.prisma.ipNeighbor.deleteMany({ where: { lastSeenAt: { lt: new Date(Date.now() - NEIGHBOR_KEEP_DAYS * 86_400_000) } } });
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
      ...(d.scanEnabled !== undefined && { scanEnabled: d.scanEnabled }),
      ...(d.scanEveryHours !== undefined && { scanEveryHours: d.scanEveryHours }),
      ...(d.autoImport !== undefined && { autoImport: d.autoImport }),
    };
  }
}
