import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access/access.service';
import { AgentTunnelService } from '../agents/agent-tunnel.service';
import { LocationsService } from '../locations/locations.service';
import { ChecklistService } from '../system/checklist.service';
import { amps } from '../locations/rack-layout';

type Tone = 'good' | 'warn' | 'bad' | 'info';

/** How an audit action reads in the activity feed. */
const LABELS: Record<string, [string, Tone]> = {
  LOGIN: ['Signed in', 'info'],
  LOGOUT: ['Signed out', 'info'],
  PASSWORD_CHANGE: ['Changed their password', 'info'],
  CREATE: ['Added', 'good'],
  UPDATE: ['Changed', 'info'],
  DELETE: ['Removed', 'warn'],
  BMC_POWER_ON: ['Powered on', 'good'],
  BMC_POWER_OFF: ['Powered off', 'warn'],
  BMC_POWER_RESET: ['Restarted', 'warn'],
  BMC_POWER_CYCLE: ['Power-cycled', 'warn'],
  BMC_POWER: ['Power action', 'warn'],
  PORTAL_POWER: ['Customer power action', 'warn'],
  PORTAL_CONSOLE: ['Customer opened the console', 'info'],
  API_POWER: ['Billing power action', 'warn'],
  API_PROVISION: ['Service created', 'good'],
  API_SUSPEND: ['Service suspended', 'bad'],
  API_UNSUSPEND: ['Service unsuspended', 'good'],
  API_TERMINATE: ['Service terminated', 'bad'],
  API_SSO: ['Customer opened the panel from billing', 'info'],
  API_CONSOLE_LINK: ['Billing made a console link', 'info'],
  SERVER_SUSPEND: ['Suspended', 'bad'],
  SERVER_UNSUSPEND: ['Suspension lifted', 'good'],
  KVM_SESSION_OPEN: ['Opened KVM', 'info'],
  KVM_SHARE_CREATE: ['Shared a console link', 'info'],
  BMC_CLIENT_LOGIN_CREATE: ['Made a temporary BMC login', 'info'],
  BMC_PASSWORD_ROTATE: ['Rotated the BMC password', 'good'],
  BMC_PASSWORD_REVEAL: ['Viewed a BMC password', 'warn'],
  CUSTOMER_CREATE: ['Customer added', 'good'],
  CUSTOMER_DELETE: ['Customer removed', 'warn'],
  CUSTOMER_PORTAL_USER_CREATE: ['Portal login created', 'good'],
  CUSTOMER_ASSIGN_SERVERS: ['Servers given to a customer', 'good'],
  CUSTOMER_UNASSIGN_SERVERS: ['Servers taken from a customer', 'warn'],
  ASSET_IMPORT: ['Imported servers', 'good'],
  API_KEY_CREATE: ['API key created', 'warn'],
  API_KEY_REVOKE: ['API key revoked', 'info'],
  API_KEY_BLOCKED_IP: ['API key used from a blocked address', 'bad'],
  AGENT_CONNECTED: ['DC agent connected', 'good'],
  AGENT_DISCONNECTED: ['DC agent disconnected', 'bad'],
  LOCATION_CREATE: ['Location added', 'good'],
  RACK_CREATE: ['Rack added', 'good'],
};
const NOISY = ['BMC_SEL_READ', 'BMC_INVENTORY_REFRESH', 'KVM_SESSION_CLOSE', 'BMC_CONSOLE_CLOSE', 'KVM_RECORDING_VIEW'];
const DOWN = new Set(['OFFLINE', 'CRITICAL']);

const words = (a: string) => a.charAt(0) + a.slice(1).toLowerCase().replace(/_/g, ' ');

/** One call for the dashboard: agents, customers, locations, power, alerts and the activity feed. */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly tunnel: AgentTunnelService,
    private readonly locations: LocationsService,
    private readonly checklist: ChecklistService,
  ) {}

  async overview(orgId: string, user: { sub: string; isSuperAdmin?: boolean }) {
    const scope = { AND: [{ organizationId: orgId }, await this.access.assetWhere()] };
    const access = await this.access.current();
    const since = new Date(Date.now() - 86_400_000);

    const [agents, assets, customers, alerts24h, openAlerts, locs, membership] = await Promise.all([
      this.prisma.agent.findMany({ where: { organizationId: orgId }, select: { id: true, name: true, lastSeenAt: true, _count: { select: { assets: true } } } }),
      this.prisma.asset.findMany({ where: scope, select: { id: true, hostname: true, ipAddress: true, status: true, vendor: true, model: true, customerId: true, suspendedAt: true } }),
      this.prisma.customer.count({ where: { organizationId: orgId, isActive: true } }),
      this.prisma.alertEvent.count({ where: { asset: scope, createdAt: { gt: since } } }),
      this.prisma.alertEvent.count({ where: { asset: scope, status: 'OPEN' } }),
      this.locations.list(orgId),
      this.prisma.organizationMember.findFirst({ where: { userId: user.sub, organizationId: orgId }, select: { role: true } }),
    ]);
    const watts = await this.locations.watts(assets.map((a) => a.id));
    const totalW = [...watts.values()].reduce((s, w) => s + w, 0);
    const online = agents.filter((a) => this.tunnel.isOnline(a.id));
    const isAdmin = !!user.isSuperAdmin || membership?.role === 'OWNER' || membership?.role === 'ADMIN';

    return {
      agents: {
        total: agents.length,
        online: online.length,
        devices: agents.reduce((s, a) => s + a._count.assets, 0),
        offline: agents.filter((a) => !this.tunnel.isOnline(a.id)).map((a) => ({ name: a.name, lastSeenAt: a.lastSeenAt })),
      },
      fleet: {
        devices: assets.length,
        up: assets.filter((a) => !DOWN.has(a.status)).length,
        down: assets.filter((a) => DOWN.has(a.status)).length,
        customers,
        rented: assets.filter((a) => a.customerId).length,
        suspended: assets.filter((a) => a.suspendedAt).length,
        alerts24h,
        openAlerts,
        powerW: Math.round(totalW),
        powerA: amps(totalW),
      },
      locations: locs.locations.map((l) => ({ id: l.id, name: l.name, devices: l.devices, up: l.up, down: l.down, powerA: l.powerA, powerW: l.powerW, rackPercent: l.rackSpace.percent, racks: l.racks })),
      unlinkedLocations: locs.unlinked.length,
      topPower: assets
        .filter((a) => watts.has(a.id))
        .map((a) => ({ id: a.id, hostname: a.hostname ?? a.ipAddress, model: [a.vendor, a.model].filter(Boolean).join(' '), watts: Math.round(watts.get(a.id)!) }))
        .sort((a, b) => b.watts - a.watts)
        .slice(0, 6),
      // The organization-wide feed shows who did what, so it is for admins with full access only
      activity: isAdmin && (!access || access.unrestricted) ? await this.activity(orgId) : null,
      // Security checklist summary for the banner (admins)
      security: isAdmin ? await this.checklist.run(orgId).then((c) => ({ serious: c.serious, warnings: c.warnings, score: c.score })).catch(() => null) : null,
    };
  }

  private async activity(orgId: string) {
    const rows = await this.prisma.auditLog.findMany({
      where: { orgId, action: { notIn: NOISY } },
      orderBy: { createdAt: 'desc' },
      take: 14,
      select: { id: true, action: true, resource: true, resourceId: true, status: true, createdAt: true, metadata: true, oldValue: true, newValue: true, user: { select: { firstName: true, lastName: true, username: true } } },
    });
    const assetIds = rows.filter((r) => r.resource === 'asset' && r.resourceId).map((r) => r.resourceId!);
    const customerIds = rows.filter((r) => r.resource === 'customer' && r.resourceId).map((r) => r.resourceId!);
    const [assets, customers] = await Promise.all([
      this.prisma.asset.findMany({ where: { id: { in: assetIds }, organizationId: orgId }, select: { id: true, hostname: true } }),
      this.prisma.customer.findMany({ where: { id: { in: customerIds }, organizationId: orgId }, select: { id: true, name: true } }),
    ]);
    const assetName = new Map(assets.map((a) => [a.id, a.hostname]));
    const customerName = new Map(customers.map((c) => [c.id, c.name]));
    return rows.map((r) => {
      const generic = r.action === 'CREATE' || r.action === 'UPDATE' || r.action === 'DELETE';
      const [verb, tone] = LABELS[r.action] ?? [words(r.action), 'info' as Tone];
      const label = generic ? `${verb} ${r.resource === 'asset' ? 'server' : r.resource.replace(/_/g, ' ')}` : verb;
      const named = (v: unknown) => (v && typeof v === 'object' ? ((v as { hostname?: string; name?: string }).hostname ?? (v as { name?: string }).name) : undefined) ?? undefined;
      const meta = (r.metadata ?? {}) as { apiKeyName?: string };
      const actor = r.user ? [r.user.firstName, r.user.lastName].filter(Boolean).join(' ') || r.user.username : meta.apiKeyName ? `API key “${meta.apiKeyName}”` : 'System';
      const target = (r.resource === 'asset' && r.resourceId ? assetName.get(r.resourceId) : r.resource === 'customer' && r.resourceId ? customerName.get(r.resourceId) : null) ?? named(r.newValue) ?? named(r.oldValue);
      const href = r.resource === 'asset' && r.resourceId && assetName.has(r.resourceId) ? `/assets/${r.resourceId}` : r.resource === 'customer' ? '/customers' : null;
      return { id: r.id, at: r.createdAt, label: r.status === 'failure' ? `${label} (failed)` : label, tone: r.status === 'failure' ? ('bad' as Tone) : tone, actor, target: target ?? null, href };
    });
  }
}
