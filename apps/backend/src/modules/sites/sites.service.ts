import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Site } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { cidrContains, cidrsOverlap, parseCidr } from '../../common/utils/cidr.util';
import { CreateSiteDto, UpdateSiteDto } from './dto/site.dto';

export interface SiteSummary extends Site {
  assetCounts: { total: number; online: number; offline: number; degraded: number; other: number };
  openAlerts: number;
  /** Every server at the site is offline: usually the site's VPN link, not the servers */
  linkSuspect: boolean;
  lastSeenAt: string | null;
}

@Injectable()
export class SitesService {
  constructor(private readonly prisma: PrismaService) {}

  private normaliseSubnets(subnets: string[] | undefined): string[] | undefined {
    if (subnets === undefined) return undefined;
    const out: string[] = [];
    for (const raw of subnets) {
      if (!raw.trim()) continue;
      const c = parseCidr(raw);
      if (!c) throw new BadRequestException(`"${raw}" is not a valid IPv4 network (use CIDR, e.g. 10.12.12.0/24)`);
      if (!out.includes(c.text)) out.push(c.text);
    }
    return out;
  }

  /** Subnets of other sites that overlap these; overlapping sites cannot share one VPN hub without NAT. */
  private async overlapWarnings(orgId: string, subnets: string[], excludeId?: string): Promise<string[]> {
    if (subnets.length === 0) return [];
    const others = await this.prisma.site.findMany({
      where: { organizationId: orgId, ...(excludeId && { id: { not: excludeId } }) },
      select: { code: true, managementSubnets: true },
    });
    const warnings: string[] = [];
    for (const s of subnets) {
      const a = parseCidr(s);
      if (!a) continue;
      for (const o of others) {
        for (const t of o.managementSubnets) {
          const b = parseCidr(t);
          if (b && cidrsOverlap(a, b)) warnings.push(`${s} overlaps ${t} at ${o.code}`);
        }
      }
    }
    return warnings;
  }

  private rethrow(err: unknown): never {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ConflictException('Another site already uses this code');
    }
    throw err;
  }

  async list(orgId: string): Promise<{ items: SiteSummary[]; unassigned: number }> {
    const [sites, byStatus, openAlerts, lastSeen, unassigned] = await Promise.all([
      this.prisma.site.findMany({ where: { organizationId: orgId }, orderBy: [{ region: 'asc' }, { name: 'asc' }] }),
      this.prisma.asset.groupBy({
        by: ['siteId', 'status'],
        where: { organizationId: orgId, siteId: { not: null } },
        _count: { _all: true },
      }),
      this.prisma.alertEvent.findMany({
        where: { status: { in: ['OPEN', 'ACKNOWLEDGED'] }, asset: { organizationId: orgId, siteId: { not: null } } },
        select: { asset: { select: { siteId: true } } },
      }),
      this.prisma.asset.groupBy({
        by: ['siteId'],
        where: { organizationId: orgId, siteId: { not: null } },
        _max: { lastSeenAt: true },
      }),
      this.prisma.asset.count({ where: { organizationId: orgId, siteId: null } }),
    ]);

    const items = sites.map((site): SiteSummary => {
      const counts = { total: 0, online: 0, offline: 0, degraded: 0, other: 0 };
      for (const row of byStatus.filter((r) => r.siteId === site.id)) {
        const n = row._count._all;
        counts.total += n;
        if (row.status === 'ONLINE') counts.online += n;
        else if (row.status === 'OFFLINE') counts.offline += n;
        else if (row.status === 'DEGRADED' || row.status === 'CRITICAL') counts.degraded += n;
        else counts.other += n;
      }
      const seen = lastSeen.find((r) => r.siteId === site.id)?._max.lastSeenAt ?? null;
      return {
        ...site,
        assetCounts: counts,
        openAlerts: openAlerts.filter((a) => a.asset.siteId === site.id).length,
        linkSuspect: counts.total >= 2 && counts.offline === counts.total,
        lastSeenAt: seen ? seen.toISOString() : null,
      };
    });
    return { items, unassigned };
  }

  async findOne(orgId: string, id: string) {
    const site = await this.prisma.site.findFirst({ where: { id, organizationId: orgId } });
    if (!site) throw new NotFoundException('Site not found');
    return site;
  }

  async create(orgId: string, dto: CreateSiteDto) {
    const managementSubnets = this.normaliseSubnets(dto.managementSubnets) ?? [];
    const warnings = await this.overlapWarnings(orgId, managementSubnets);
    let site: Site;
    try {
      site = await this.prisma.site.create({
        data: { ...dto, code: dto.code.toUpperCase(), managementSubnets, organizationId: orgId },
      });
    } catch (err) {
      this.rethrow(err);
    }
    const adoptedAssets = await this.adoptUnassignedAssets(orgId, site);
    return { ...site, warnings, adoptedAssets };
  }

  async update(orgId: string, id: string, dto: UpdateSiteDto) {
    await this.findOne(orgId, id);
    const managementSubnets = this.normaliseSubnets(dto.managementSubnets);
    const warnings = managementSubnets ? await this.overlapWarnings(orgId, managementSubnets, id) : [];
    let site: Site;
    try {
      site = await this.prisma.site.update({
        where: { id },
        data: {
          ...dto,
          ...(dto.code && { code: dto.code.toUpperCase() }),
          ...(managementSubnets && { managementSubnets }),
        },
      });
    } catch (err) {
      this.rethrow(err);
    }
    const adoptedAssets = managementSubnets ? await this.adoptUnassignedAssets(orgId, site) : 0;
    return { ...site, warnings, adoptedAssets };
  }

  async remove(orgId: string, id: string) {
    await this.findOne(orgId, id);
    // Servers stay; they just lose their site (onDelete: SetNull)
    await this.prisma.site.delete({ where: { id } });
    return { message: 'Site deleted; its servers are now unassigned' };
  }

  /** The site whose management subnets contain this address (the most specific subnet wins). */
  async matchByIp(orgId: string, ip: string | null | undefined): Promise<Site | null> {
    if (!ip) return null;
    const sites = await this.prisma.site.findMany({ where: { organizationId: orgId } });
    let best: { site: Site; prefix: number } | null = null;
    for (const site of sites) {
      for (const s of site.managementSubnets) {
        const c = parseCidr(s);
        if (c && cidrContains(c, ip) && (!best || c.prefix > best.prefix)) best = { site, prefix: c.prefix };
      }
    }
    return best?.site ?? null;
  }

  /** Site for a new or updated server: an explicit id (checked against the org) or a subnet match on its IPs. */
  async resolveForAsset(orgId: string, siteId: string | null | undefined, ips: Array<string | null | undefined>) {
    if (siteId) return (await this.findOne(orgId, siteId)).id;
    for (const ip of ips) {
      const match = await this.matchByIp(orgId, ip);
      if (match) return match.id;
    }
    return null;
  }

  /** Servers without a site whose BMC or host IP falls in this site's subnets join it. */
  private async adoptUnassignedAssets(orgId: string, site: Site): Promise<number> {
    if (site.managementSubnets.length === 0) return 0;
    const nets = site.managementSubnets
      .map((s) => parseCidr(s))
      .filter((c): c is NonNullable<typeof c> => c !== null);
    const candidates = await this.prisma.asset.findMany({
      where: { organizationId: orgId, siteId: null },
      select: { id: true, ipAddress: true, ipmiAddress: true },
    });
    const ids = candidates
      .filter((a) =>
        nets.some(
          (n) => (a.ipmiAddress && cidrContains(n, a.ipmiAddress)) || (a.ipAddress && cidrContains(n, a.ipAddress)),
        ),
      )
      .map((a) => a.id);
    if (ids.length === 0) return 0;
    await this.prisma.asset.updateMany({ where: { id: { in: ids } }, data: { siteId: site.id } });
    return ids.length;
  }
}
