import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access/access.service';
import { Report, toCsv, toPdf, toXlsx } from '../inventory/fleet/fleet.reports';
import { computeUptime, duration, monthPeriod, StatusChange } from './uptime';

export interface SlaRow {
  id: string;
  hostname: string;
  customer: string | null;
  percent: number | null;
  downMinutes: number;
  maintenanceMinutes: number;
  outages: Array<{ start: Date; end: Date; minutes: number; ongoing: boolean }>;
  longestMinutes: number;
}

const changeOf = (e: { occurredAt: Date; details: Prisma.JsonValue }): StatusChange | null => {
  const d = (e.details ?? {}) as { from?: string; to?: string };
  return d.from && d.to ? { at: e.occurredAt, from: d.from, to: d.to } : null;
};

/** Monthly availability per server from the recorded status changes (monitoring checks every 5 minutes). */
@Injectable()
export class SlaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  async report(orgId: string, month: string, customerId?: string, assetId?: string) {
    let period: { from: Date; to: Date };
    try {
      period = monthPeriod(month);
    } catch {
      throw new BadRequestException('Month must look like 2026-10');
    }
    const now = new Date();
    if (period.from > now) throw new BadRequestException('That month has not started yet');
    const to = period.to > now ? now : period.to;

    const assets = await this.prisma.asset.findMany({
      where: { AND: [{ organizationId: orgId }, await this.access.assetWhere(), ...(customerId ? [{ customerId }] : []), ...(assetId ? [{ id: assetId }] : [])] },
      select: { id: true, hostname: true, ipAddress: true, status: true, createdAt: true, customer: { select: { name: true } } },
      orderBy: { hostname: 'asc' },
    });
    const ids = assets.map((a) => a.id);
    const statusEvent = { assetId: { in: ids }, source: 'SYSTEM' as const, message: { startsWith: 'Status changed from' } };
    const [inside, before] = await Promise.all([
      this.prisma.eventLog.findMany({ where: { ...statusEvent, occurredAt: { gt: period.from, lt: to } }, select: { assetId: true, occurredAt: true, details: true }, orderBy: { occurredAt: 'asc' } }),
      this.prisma.eventLog.findMany({ where: { ...statusEvent, occurredAt: { lte: period.from } }, select: { assetId: true, occurredAt: true, details: true }, orderBy: { occurredAt: 'desc' }, distinct: ['assetId'] }),
    ]);

    const rows: SlaRow[] = assets.map((a) => {
      const changes = [...before, ...inside].filter((e) => e.assetId === a.id).map(changeOf).filter((c): c is StatusChange => !!c);
      // Without any history, the current status is the best guess for the whole period
      const u = computeUptime(changes, { from: period.from, to }, { fallback: a.status, createdAt: a.createdAt });
      return {
        id: a.id,
        hostname: a.hostname ?? a.ipAddress ?? a.id,
        customer: a.customer?.name ?? null,
        percent: u.percent,
        downMinutes: u.downMinutes,
        maintenanceMinutes: u.maintenanceMinutes,
        outages: u.outages,
        longestMinutes: u.outages.reduce((m, o) => Math.max(m, o.minutes), 0),
      };
    });
    const measured = rows.filter((r) => r.percent !== null);
    const average = measured.length ? Math.round((measured.reduce((s, r) => s + (r.percent ?? 0), 0) / measured.length) * 1000) / 1000 : null;
    return { month, from: period.from, to, partial: to < period.to, average, servers: rows };
  }

  /** The report as PDF, Excel or CSV (same layout as the inventory reports). */
  async export(orgId: string, month: string, format: 'pdf' | 'xlsx' | 'csv', customerId?: string) {
    const r = await this.report(orgId, month, customerId);
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { name: true } });
    const customer = customerId ? (await this.prisma.customer.findFirst({ where: { id: customerId, organizationId: orgId }, select: { name: true } }))?.name : null;
    const report: Report = {
      title: `Uptime report ${month}${customer ? ` · ${customer}` : ''}`,
      columns: [
        { header: 'Server', width: 24 },
        { header: 'Customer', width: 20 },
        { header: 'Uptime', width: 10, align: 'right' },
        { header: 'Downtime', width: 14, align: 'right' },
        { header: 'Outages', width: 9, align: 'right' },
        { header: 'Longest outage', width: 14, align: 'right' },
        { header: 'Planned maintenance', width: 16, align: 'right' },
        { header: 'Outage times (IST)', width: 44 },
      ],
      rows: r.servers.map((s) => [
        s.hostname,
        s.customer ?? '—',
        s.percent === null ? 'not watched' : `${s.percent.toFixed(3)}%`,
        duration(s.downMinutes),
        s.outages.length,
        s.longestMinutes ? duration(s.longestMinutes) : '—',
        s.maintenanceMinutes ? duration(s.maintenanceMinutes) : '—',
        s.outages
          .slice(0, 6)
          .map((o) => `${ist(o.start)} – ${o.ongoing ? 'ongoing' : ist(o.end)}`)
          .join('\n') + (s.outages.length > 6 ? `\n+${s.outages.length - 6} more` : ''),
      ]),
      totals: `${r.servers.length} servers · average uptime ${r.average === null ? '—' : `${r.average.toFixed(3)}%`}${r.partial ? ' · month in progress' : ''} · measured from 5-minute checks; planned maintenance is not counted`,
    };
    const meta = { org: org?.name ?? 'Organization', generatedAt: new Date(), filters: customer ? `customer: ${customer}` : '' };
    const base = `ironwatch-uptime-${month}${customer ? `-${customer.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}` : ''}`;
    if (format === 'csv') return { body: toCsv(report), type: 'text/csv; charset=utf-8', filename: `${base}.csv` };
    if (format === 'xlsx') return { body: await toXlsx(report, meta), type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', filename: `${base}.xlsx` };
    return { body: await toPdf(report, meta), type: 'application/pdf', filename: `${base}.pdf` };
  }
}

/** "05 Oct 14:30" in Indian time */
function ist(d: Date) {
  return new Date(d.getTime() + 5.5 * 3_600_000).toISOString().replace(/^\d{4}-(\d{2})-(\d{2})T(\d{2}):(\d{2}).*$/, (_m, mo, dd, hh, mi) => `${dd} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(mo) - 1]} ${hh}:${mi}`);
}
