import { Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AgentTunnelService, hashAgentToken } from './agent-tunnel.service';

const newToken = () => `iwa_${randomBytes(32).toString('base64url')}`;

@Injectable()
export class AgentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tunnel: AgentTunnelService,
  ) {}

  async list(orgId: string) {
    const agents = await this.prisma.agent.findMany({
      where: { organizationId: orgId },
      orderBy: { name: 'asc' },
      include: { _count: { select: { assets: true } } },
    });
    return agents.map(({ tokenHash: _hidden, _count, ...a }) => ({
      ...a,
      online: this.tunnel.isOnline(a.id),
      connectedSince: this.tunnel.connectedSince(a.id),
      assetCount: _count.assets,
    }));
  }

  async findOne(orgId: string, id: string) {
    const agent = await this.prisma.agent.findFirst({ where: { id, organizationId: orgId } });
    if (!agent) throw new NotFoundException('Agent not found');
    return agent;
  }

  /** Returns the secret token once; only its hash is stored. */
  async create(orgId: string, dto: { name: string; location?: string }) {
    const token = newToken();
    const agent = await this.prisma.agent.create({
      data: { organizationId: orgId, name: dto.name.trim(), location: dto.location?.trim() || null, tokenHash: hashAgentToken(token) },
    });
    const { tokenHash: _hidden, ...safe } = agent;
    return { ...safe, online: false, assetCount: 0, token };
  }

  async update(orgId: string, id: string, dto: { name?: string; location?: string }) {
    await this.findOne(orgId, id);
    const agent = await this.prisma.agent.update({
      where: { id },
      data: { ...(dto.name !== undefined && { name: dto.name.trim() }), ...(dto.location !== undefined && { location: dto.location.trim() || null }) },
    });
    const { tokenHash: _hidden, ...safe } = agent;
    return safe;
  }

  /** New token; the running agent is disconnected until it is restarted with the new one. */
  async rotateToken(orgId: string, id: string) {
    await this.findOne(orgId, id);
    const token = newToken();
    await this.prisma.agent.update({ where: { id }, data: { tokenHash: hashAgentToken(token) } });
    this.tunnel.kick(id, 'token replaced');
    return { id, token };
  }

  async remove(orgId: string, id: string) {
    await this.findOne(orgId, id);
    this.tunnel.kick(id, 'agent deleted');
    await this.prisma.agent.delete({ where: { id } }); // servers fall back to direct access
    return { message: 'Agent deleted; its servers are now reached directly' };
  }
}
