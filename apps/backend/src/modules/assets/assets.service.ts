import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AssetStatus, AssetType, CredentialType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PaginationDto, paginate } from '../../common/dto/pagination.dto';
import { CreateAssetDto, UpdateAssetDto, AssetFilterDto } from './dto/asset.dto';
import { AuditService } from '../audit/audit.service';

/** Date-only strings (2024-03-15) from the API become Dates; null clears the field. */
function withDates<T extends { purchaseDate?: string | null; warrantyExpiry?: string | null }>(dto: T) {
  const toDate = (v: string | null | undefined) => (v === undefined ? undefined : v === null ? null : new Date(v));
  return { ...dto, purchaseDate: toDate(dto.purchaseDate), warrantyExpiry: toDate(dto.warrantyExpiry) };
}

@Injectable()
export class AssetsService {
  constructor(
    private prisma: PrismaService,
    private auditService: AuditService,
  ) {}

  async findAll(orgId: string, pagination: PaginationDto, filters?: AssetFilterDto) {
    const search = pagination.search;

    // hasIpmi and search both need OR groups, so each goes in its own AND clause
    const bmcCapable: Prisma.AssetWhereInput = {
      OR: [
        { AND: [{ ipmiAddress: { not: null } }, { ipmiAddress: { not: '' } }] },
        { credentials: { some: { type: { in: [CredentialType.IPMI, CredentialType.REDFISH] } } } },
      ],
    };

    const where: Prisma.AssetWhereInput = {
      organizationId: orgId,
      ...(filters?.type && { assetType: filters.type }),
      ...(filters?.status && { status: filters.status }),
      ...(filters?.datacenter && { datacenter: filters.datacenter }),
      ...(filters?.vendor && { vendor: { contains: filters.vendor, mode: 'insensitive' as const } }),
      ...(filters?.hasIpmi && { AND: [bmcCapable] }),
      ...(search && {
        OR: [
          { hostname: { contains: search, mode: 'insensitive' as const } },
          { ipAddress: { contains: search } },
          { serialNumber: { contains: search, mode: 'insensitive' as const } },
          { vendor: { contains: search, mode: 'insensitive' as const } },
          { model: { contains: search, mode: 'insensitive' as const } },
        ],
      }),
    };

    const [items, total] = await Promise.all([
      this.prisma.asset.findMany({
        where,
        include: {
          agent: { select: { id: true, name: true, location: true } },
          _count: {
            select: { metrics: true, eventLogs: true, alertEvents: true },
          },
        },
        orderBy: { [pagination.sortBy || 'createdAt']: pagination.sortOrder || 'desc' },
        skip: pagination.skip,
        take: pagination.limit,
      }),
      this.prisma.asset.count({ where }),
    ]);

    return paginate(items, total, pagination);
  }

  async findOne(id: string, orgId: string) {
    const asset = await this.prisma.asset.findFirst({
      where: { id, organizationId: orgId },
      include: {
        credentials: {
          select: {
            id: true,
            type: true,
            username: true,
            port: true,
            isDefault: true,
            createdAt: true,
          },
        },
        agent: { select: { id: true, name: true, location: true } },
        ipmiData: true,
        redfishData: true,
        vmwareHostData: true,
        proxmoxNodeData: true,
        projects: {
          include: {
            project: { select: { id: true, name: true, color: true } },
          },
        },
        _count: {
          select: {
            metrics: true,
            eventLogs: true,
            alertEvents: true,
            firmwareUpdates: true,
          },
        },
      },
    });

    if (!asset) throw new NotFoundException('Asset not found');
    return asset;
  }

  /** '' means "reach directly"; any other id must be a DC agent of this organization. */
  private async resolveAgentId(orgId: string, agentId: string | null | undefined): Promise<string | null | undefined> {
    if (agentId === undefined) return undefined;
    if (!agentId) return null;
    const agent = await this.prisma.agent.findFirst({ where: { id: agentId, organizationId: orgId }, select: { id: true } });
    if (!agent) throw new BadRequestException('DC agent not found');
    return agent.id;
  }

  async create(orgId: string, dto: CreateAssetDto, userId: string) {
    const { type, agentId, ...rest } = dto;
    const resolvedAgentId = await this.resolveAgentId(orgId, agentId);
    const asset = await this.prisma.asset.create({
      data: {
        ...withDates(rest),
        ...(resolvedAgentId && { agentId: resolvedAgentId }),
        assetType: type,
        organizationId: orgId,
        discoveredAt: new Date(),
      },
    });

    void this.auditService.log({
      userId,
      orgId,
      action: 'CREATE',
      resource: 'asset',
      resourceId: asset.id,
      newValue: { hostname: asset.hostname, ipAddress: asset.ipAddress, assetType: asset.assetType },
    });

    return asset;
  }

  async update(id: string, orgId: string, dto: UpdateAssetDto, userId: string) {
    const existing = await this.findOne(id, orgId);
    const { type, agentId, ...rest } = dto;
    const resolvedAgentId = await this.resolveAgentId(orgId, agentId);

    const asset = await this.prisma.asset.update({
      where: { id },
      data: { ...withDates(rest), ...(type && { assetType: type }), ...(resolvedAgentId !== undefined && { agentId: resolvedAgentId }) },
    });

    void this.auditService.log({
      userId,
      orgId,
      action: 'UPDATE',
      resource: 'asset',
      resourceId: id,
      oldValue: { status: existing.status, hostname: existing.hostname },
      newValue: { status: asset.status, hostname: asset.hostname },
    });

    return asset;
  }

  async remove(id: string, orgId: string, userId: string) {
    const asset = await this.findOne(id, orgId);
    await this.prisma.asset.delete({ where: { id } });

    void this.auditService.log({
      userId,
      orgId,
      action: 'DELETE',
      resource: 'asset',
      resourceId: id,
      oldValue: { hostname: asset.hostname, ipAddress: asset.ipAddress },
    });

    return { message: 'Asset deleted successfully' };
  }

  async updateStatus(id: string, orgId: string, status: AssetStatus) {
    return this.prisma.asset.update({
      where: { id },
      data: { status, lastSeenAt: status === AssetStatus.ONLINE ? new Date() : undefined },
    });
  }

  async getStats(orgId: string) {
    const [total, byStatus, byType, activeAlerts] = await Promise.all([
      this.prisma.asset.count({ where: { organizationId: orgId } }),
      this.prisma.asset.groupBy({
        by: ['status'],
        where: { organizationId: orgId },
        _count: { status: true },
      }),
      this.prisma.asset.groupBy({
        by: ['assetType'],
        where: { organizationId: orgId },
        _count: { assetType: true },
      }),
      this.prisma.alertEvent.count({
        where: { asset: { organizationId: orgId }, status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
      }),
    ]);

    return {
      total,
      activeAlerts,
      byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count.status])),
      byType: Object.fromEntries(byType.map((t) => [t.assetType, t._count.assetType])),
    };
  }

  async getRecentlyAdded(orgId: string, limit = 10) {
    return this.prisma.asset.findMany({
      where: { organizationId: orgId },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        hostname: true,
        ipAddress: true,
        assetType: true,
        status: true,
        vendor: true,
        model: true,
        createdAt: true,
      },
    });
  }

  async getActivity(orgId: string, limit = 8) {
    const logs = await this.prisma.auditLog.findMany({
      where: { orgId, resource: 'asset' },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: { user: { select: { username: true, firstName: true, lastName: true } } },
    });

    const assetIds = [...new Set(logs.map((l) => l.resourceId).filter(Boolean) as string[])];
    const assets = await this.prisma.asset.findMany({
      where: { id: { in: assetIds } },
      select: { id: true, hostname: true },
    });
    const assetMap = Object.fromEntries(assets.map((a) => [a.id, a.hostname]));

    return {
      items: logs.map((l) => ({
        id: l.id,
        assetId: l.resourceId ?? '',
        hostname: (l.resourceId && assetMap[l.resourceId]) ? assetMap[l.resourceId] : (l.newValue as Record<string, unknown>)?.hostname as string ?? 'Unknown',
        action: l.action,
        performedBy: l.user ? (l.user.firstName ? `${l.user.firstName} ${l.user.lastName ?? ''}`.trim() : l.user.username) : 'System',
        timestamp: l.createdAt.toISOString(),
      })),
    };
  }
}
