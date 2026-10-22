import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { Report, toCsv, toPdf, toXlsx } from '../inventory/fleet/fleet.reports';
import { LocationsService } from '../locations/locations.service';

export type BusinessReport = 'clients' | 'orders' | 'general';
const CYCLE_MONTHS: Record<string, number> = { monthly: 1, quarterly: 3, 'half-yearly': 6, yearly: 12 };
const STATUS_LABEL: Record<string, string> = { ACTIVE: 'Active', SUSPENDED: 'Suspended', PENDING: 'Pending', TERMINATED: 'Ended' };
// "Rs" rather than the rupee sign: the PDF's built-in font has no ₹
const inr = (n: number) => `Rs ${Math.round(n).toLocaleString('en-IN')}`;
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '');

/** Monthly value of a price paid every `cycle`; one-time and unknown cycles count as nothing. */
export const monthly = (price: number | null, cycle: string | null) => (price && cycle && CYCLE_MONTHS[cycle] ? price / CYCLE_MONTHS[cycle] : 0);

/** Clients, Orders and General (whole-organization summary) reports, in the same formats as the inventory reports. */
@Injectable()
export class BusinessReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly locations: LocationsService,
  ) {}

  async build(orgId: string, type: BusinessReport): Promise<Report> {
    if (type === 'clients') return this.clients(orgId);
    if (type === 'orders') return this.orders(orgId);
    return this.general(orgId);
  }

  async export(orgId: string, type: BusinessReport, format: 'pdf' | 'xlsx' | 'csv') {
    const report = await this.build(orgId, type);
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { name: true } });
    const meta = { org: org?.name ?? 'Organization', generatedAt: new Date(), filters: '' };
    const base = `ironwatch-${type}-report`;
    if (format === 'csv') return { body: toCsv(report), type: 'text/csv; charset=utf-8', filename: `${base}.csv` };
    if (format === 'xlsx') return { body: await toXlsx(report, meta), type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', filename: `${base}.xlsx` };
    return { body: await toPdf(report, meta), type: 'application/pdf', filename: `${base}.pdf` };
  }

  private async clients(orgId: string): Promise<Report> {
    const customers = await this.prisma.customer.findMany({
      where: { organizationId: orgId },
      orderBy: { name: 'asc' },
      include: {
        _count: { select: { assets: true, members: true } },
        services: { select: { status: true, price: true, billingCycle: true } },
      },
    });
    let total = 0;
    const rows = customers.map((c) => {
      const open = c.services.filter((s) => s.status === 'ACTIVE');
      const mrr = open.reduce((s, x) => s + monthly(x.price, x.billingCycle), 0);
      total += mrr;
      return [
        c.name,
        c.externalRef ?? '',
        c.email ?? '',
        c.isActive ? 'Active' : 'Switched off',
        c._count.assets,
        open.length,
        c.services.filter((s) => s.status === 'SUSPENDED').length,
        c._count.members,
        mrr ? inr(mrr) : '—',
      ];
    });
    return {
      title: 'Clients',
      columns: [
        { header: 'Client', width: 26 },
        { header: 'Billing id', width: 10 },
        { header: 'Email', width: 24 },
        { header: 'State', width: 10 },
        { header: 'Servers', width: 8, align: 'right' },
        { header: 'Active orders', width: 9, align: 'right' },
        { header: 'Suspended', width: 9, align: 'right' },
        { header: 'Portal logins', width: 9, align: 'right' },
        { header: 'Monthly value', width: 12, align: 'right' },
      ],
      rows,
      totals: `${customers.length} clients · monthly value of active orders ${inr(total)}`,
    };
  }

  private async orders(orgId: string): Promise<Report> {
    const services = await this.prisma.service.findMany({
      where: { organizationId: orgId },
      orderBy: { number: 'asc' },
      include: { customer: { select: { name: true } }, assets: { select: { hostname: true } } },
    });
    const by = (s: string) => services.filter((x) => x.status === s).length;
    return {
      title: 'Orders',
      columns: [
        { header: '#', width: 5, align: 'right' },
        { header: 'Client', width: 22 },
        { header: 'Type', width: 11 },
        { header: 'Servers / space', width: 30 },
        { header: 'Status', width: 10 },
        { header: 'Price', width: 11, align: 'right' },
        { header: 'Cycle', width: 9 },
        { header: 'Billing id', width: 9 },
        { header: 'Started', width: 10 },
        { header: 'Ended / suspended', width: 12 },
      ],
      rows: services.map((s) => [
        s.number,
        s.customer.name,
        s.type === 'COLOCATION' ? 'Colocation' : s.type === 'DEDICATED' ? 'Dedicated' : 'Other',
        s.type === 'COLOCATION' ? [s.coloLocation, s.coloRack, s.coloUnits ? `${s.coloUnits}U` : null, s.coloPowerKw ? `${s.coloPowerKw} kW` : null].filter(Boolean).join(' · ') : s.assets.map((a) => a.hostname).join(', '),
        STATUS_LABEL[s.status] ?? s.status,
        s.price != null ? inr(s.price) : '',
        s.billingCycle ?? '',
        s.externalRef ?? '',
        day(s.startedAt),
        day(s.terminatedAt ?? s.suspendedAt),
      ]),
      totals: `${services.length} orders · ${by('ACTIVE')} active · ${by('SUSPENDED')} suspended · ${by('PENDING')} pending · ${by('TERMINATED')} ended`,
    };
  }

  private async general(orgId: string): Promise<Report> {
    const [locs, assets, customers, services, subnets, alerts] = await Promise.all([
      this.locations.list(orgId),
      this.prisma.asset.groupBy({ by: ['assetType', 'status'], where: { organizationId: orgId }, _count: true }),
      this.prisma.customer.count({ where: { organizationId: orgId, isActive: true } }),
      this.prisma.service.findMany({ where: { organizationId: orgId }, select: { status: true, price: true, billingCycle: true } }),
      this.prisma.subnet.findMany({ where: { organizationId: orgId }, select: { cidr: true, _count: { select: { allocations: true } } } }),
      this.prisma.alertEvent.count({ where: { asset: { organizationId: orgId }, status: 'OPEN' } }),
    ]);
    const rows: Array<Array<string | number>> = [];
    const total = assets.reduce((s, a) => s + a._count, 0);
    const down = assets.filter((a) => a.status === 'OFFLINE' || a.status === 'CRITICAL').reduce((s, a) => s + a._count, 0);
    rows.push(['Devices', 'All devices', total]);
    rows.push(['Devices', 'Up', total - down]);
    rows.push(['Devices', 'Down (offline or critical)', down]);
    const types = new Map<string, number>();
    for (const a of assets) types.set(a.assetType, (types.get(a.assetType) ?? 0) + a._count);
    for (const [t, n] of [...types].sort((a, b) => b[1] - a[1])) rows.push(['Devices by type', t.replace(/_/g, ' ').toLowerCase(), n]);
    for (const l of locs.locations) {
      rows.push(['Locations', l.name, `${l.devices} devices (${l.up} up, ${l.down} down) · ${l.racks} racks · ${l.rackSpace.percent ?? '—'}% rack space · ${l.powerA} A`]);
    }
    rows.push(['Clients', 'Active clients', customers]);
    for (const s of ['ACTIVE', 'SUSPENDED', 'PENDING', 'TERMINATED']) rows.push(['Orders', STATUS_LABEL[s], services.filter((x) => x.status === s).length]);
    rows.push(['Orders', 'Monthly value of active orders', inr(services.filter((s) => s.status === 'ACTIVE').reduce((t, s) => t + monthly(s.price, s.billingCycle), 0))]);
    for (const n of subnets) rows.push(['IP addresses', n.cidr, `${n._count.allocations} recorded`]);
    rows.push(['Alerts', 'Open alerts', alerts]);
    return {
      title: 'General report',
      columns: [
        { header: 'Area', width: 16 },
        { header: 'Item', width: 30 },
        { header: 'Value', width: 54 },
      ],
      rows,
    };
  }
}
