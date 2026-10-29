import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Tracked } from '../../../common/ops/ops-registry';
import { driveRisks } from '../disk-health';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AccessService } from '../../../common/access/access.service';
import { InventoryService } from '../inventory.service';
import { NotificationsService } from '../../notifications/notifications.service';
import type { HwInventory } from '../inventory.normalizer';
import { FleetFilters, FleetRow, filterRows, firmwareGaps, fleetTotals, forecast, memoryHeadroom, rackUtilization, SnapshotPoint, toFleetRow } from './fleet.util';
import { buildReport, REPORT_TITLES, ReportFormat, ReportType, toCsv, toPdf, toXlsx } from './fleet.reports';

const SYNC_CONCURRENCY = 4;

export interface SyncState {
  running: boolean;
  total: number;
  done: number;
  failed: number;
  startedAt: string | null;
  finishedAt: string | null;
  errors: Array<{ hostname: string; message: string }>;
}

@Injectable()
export class FleetService {
  private readonly logger = new Logger(FleetService.name);
  private readonly sync = new Map<string, SyncState>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly notifications: NotificationsService,
    private readonly access: AccessService,
  ) {}

  /** Every server of the organization with its stored inventory, as fleet rows. */
  async load(orgId: string): Promise<{ rows: FleetRow[]; inventories: Map<string, Partial<HwInventory>> }> {
    const assets = await this.prisma.asset.findMany({
      where: { AND: [{ organizationId: orgId, assetType: { notIn: ['SWITCH', 'PDU', 'UPS', 'BLADE_CHASSIS'] } }, await this.access.assetWhere()] },
      include: { hardwareInventory: { select: { data: true, collectedAt: true } } },
      orderBy: { hostname: 'asc' },
    });
    const inventories = new Map<string, Partial<HwInventory>>();
    const now = new Date();
    const rows = assets.map((a) => {
      const inv = (a.hardwareInventory?.data as Partial<HwInventory> | undefined) ?? null;
      if (inv) inventories.set(a.id, inv);
      return toFleetRow(a, inv, a.hardwareInventory?.collectedAt ?? null, now);
    });
    return { rows, inventories };
  }

  /** Every disk at risk, worst first, from the latest inventory of each server. */
  async diskRisks(orgId: string) {
    const { rows, inventories } = await this.load(orgId);
    return rows
      .flatMap((r) => driveRisks(inventories.get(r.id)).map((risk) => ({ assetId: r.id, hostname: r.hostname, datacenter: r.datacenter, rack: r.rack, ...risk })))
      .sort((x, y) => (x.level === y.level ? x.hostname.localeCompare(y.hostname) : x.level === 'critical' ? -1 : 1));
  }

  async summary(orgId: string) {
    const { rows } = await this.load(orgId);
    const totals = fleetTotals(rows);
    const withRedfish = await this.prisma.asset.count({ where: { organizationId: orgId, credentials: { some: { type: 'REDFISH' } } } });
    const attention = rows
      .filter((r) => r.health === 'Critical' || r.health === 'Warning')
      .sort((a, b) => (a.health === b.health ? a.hostname.localeCompare(b.hostname) : a.health === 'Critical' ? -1 : 1))
      .slice(0, 10)
      .map((r) => ({ id: r.id, hostname: r.hostname, health: r.health, problems: r.problems.slice(0, 4) }));
    return { ...totals, withRedfish, attention, sync: this.syncStatus(orgId) };
  }

  async servers(orgId: string, filters: FleetFilters) {
    const { rows } = await this.load(orgId);
    return { items: filterRows(rows, filters), total: rows.length };
  }

  /** Servers behind the newest BIOS/BMC firmware of their model. */
  async firmware(orgId: string) {
    const { rows } = await this.load(orgId);
    return firmwareGaps(rows);
  }

  /** Values for the filter dropdowns. */
  async filterOptions(orgId: string) {
    const { rows } = await this.load(orgId);
    const uniq = (fn: (r: FleetRow) => string | null) => [...new Set(rows.map(fn).filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return {
      datacenters: uniq((r) => r.datacenter),
      racks: uniq((r) => r.rack),
      vendors: uniq((r) => r.vendor),
      models: uniq((r) => r.model),
      cpus: uniq((r) => r.cpuGeneration ?? r.cpuModel),
    };
  }

  // ── Sync ────────────────────────────────────────────────────────────────────

  syncStatus(orgId: string): SyncState {
    return this.sync.get(orgId) ?? { running: false, total: 0, done: 0, failed: 0, startedAt: null, finishedAt: null, errors: [] };
  }

  /** Reads the inventory of every server that has a Redfish credential, a few at a time, in the background. */
  async syncAll(orgId: string) {
    const current = this.sync.get(orgId);
    if (current?.running) return current;
    const assets = await this.prisma.asset.findMany({
      where: { organizationId: orgId, credentials: { some: { type: 'REDFISH' } } },
      select: { id: true, hostname: true, ipmiAddress: true },
    });
    const state: SyncState = { running: true, total: assets.length, done: 0, failed: 0, startedAt: new Date().toISOString(), finishedAt: null, errors: [] };
    this.sync.set(orgId, state);
    void (async () => {
      const queue = [...assets];
      const worker = async () => {
        for (let a = queue.shift(); a; a = queue.shift()) {
          try {
            await this.inventory.refresh(a.id, orgId);
          } catch (err) {
            state.failed++;
            if (state.errors.length < 50) state.errors.push({ hostname: a.hostname ?? a.ipmiAddress ?? a.id, message: err instanceof Error ? err.message : String(err) });
          }
          state.done++;
        }
      };
      await Promise.all(Array.from({ length: SYNC_CONCURRENCY }, worker));
      state.running = false;
      state.finishedAt = new Date().toISOString();
      this.logger.log(`Inventory sync for org ${orgId}: ${state.done - state.failed}/${state.total} servers`);
      await this.snapshot(orgId).catch(() => undefined);
    })();
    return state;
  }

  /** Daily: refresh every organization's inventory (the scheduler also refreshes servers older than 6 h). */
  @Cron('30 1 * * *')
  @Tracked('Inventory snapshot', 'daily 01:30')
  async nightly() {
    const orgs = await this.prisma.organization.findMany({ select: { id: true } });
    for (const o of orgs) await this.syncAll(o.id).catch((e) => this.logger.warn(`Nightly inventory sync failed: ${e}`));
  }

  /** One totals snapshot per organization per day, for growth forecasts. */
  async snapshot(orgId: string) {
    const { rows } = await this.load(orgId);
    const t = fleetTotals(rows);
    const day = new Date().toISOString().slice(0, 10);
    const data = { servers: t.servers, cores: t.cores, ramGiB: t.ramGiB, storageTB: t.storageTB, sockets: t.sockets, drives: t.driveCount } as Prisma.InputJsonValue;
    await this.prisma.inventorySnapshot.upsert({
      where: { organizationId_day: { organizationId: orgId, day } },
      create: { organizationId: orgId, day, data },
      update: { data, takenAt: new Date() },
    });
  }

  // ── Capacity planning ───────────────────────────────────────────────────────

  async capacity(orgId: string) {
    const { rows, inventories } = await this.load(orgId);
    await this.snapshot(orgId).catch(() => undefined); // keep today's point current
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } });
    const rackSizeU = Number((org?.settings as { rackSizeU?: number } | null)?.rackSizeU) || 42;

    const snaps = await this.prisma.inventorySnapshot.findMany({ where: { organizationId: orgId }, orderBy: { takenAt: 'asc' }, take: 400 });
    const points: SnapshotPoint[] = snaps.map((s) => {
      const d = s.data as Record<string, number>;
      return { takenAt: s.takenAt, servers: d.servers ?? 0, cores: d.cores ?? 0, ramGiB: d.ramGiB ?? 0, storageTB: d.storageTB ?? 0 };
    });

    // Storage: raw drive capacity, how much sits in RAID volumes, and drives in no volume
    let rawGB = 0;
    let inVolumesGB = 0;
    let unassignedGB = 0;
    let serversWithVolumes = 0;
    for (const r of rows) {
      const inv = inventories.get(r.id);
      const drives = (inv?.drives ?? []).filter((d) => d.state !== 'Absent');
      const volumes = inv?.volumes ?? [];
      rawGB += drives.reduce((s, d) => s + (d.capacityGB ?? 0), 0);
      if (volumes.length) {
        serversWithVolumes++;
        inVolumesGB += volumes.reduce((s, v) => s + (v.capacityGB ?? 0), 0);
        const used = new Set(volumes.flatMap((v) => v.driveIds));
        unassignedGB += drives.filter((d) => !used.has(d.id)).reduce((s, d) => s + (d.capacityGB ?? 0), 0);
      }
    }

    const totals = fleetTotals(rows);
    return {
      memory: { installedGiB: totals.ramGiB, dimmSlots: totals.dimmSlots, dimmsPopulated: totals.dimmsPopulated, ...memoryHeadroom(rows) },
      storage: {
        rawTB: Math.round(rawGB / 10) / 100,
        inVolumesTB: Math.round(inVolumesGB / 10) / 100,
        unassignedTB: Math.round(unassignedGB / 10) / 100,
        serversWithVolumes,
        note: 'Used/free space inside the operating system is not visible to the BMC; free capacity here means drives not assigned to any RAID volume.',
      },
      racks: { sizeU: rackSizeU, items: rackUtilization(rows, rackSizeU), serversWithoutRack: rows.filter((r) => !r.rack).length },
      forecast: forecast(points),
    };
  }

  // ── Reports ─────────────────────────────────────────────────────────────────

  /** Monday 09:00 IST: each organization gets its weekly hardware summary with the server report PDF. */
  @Cron('0 30 3 * * 1')
  @Tracked('Weekly report', 'Monday 09:00 IST')
  async weeklyReports() {
    const orgs = await this.prisma.organization.findMany({ where: { assets: { some: {} }, alertChannels: { some: { isActive: true } } }, select: { id: true } });
    for (const o of orgs) await this.sendWeeklyReport(o.id).catch((e) => this.logger.warn(`Weekly report for ${o.id} failed: ${e instanceof Error ? e.message : e}`));
  }

  /** Summary text plus the server inventory PDF to every active alert channel of the organization. */
  async sendWeeklyReport(orgId: string) {
    const s = await this.summary(orgId);
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { name: true } });
    const weekAgo = new Date(Date.now() - 7 * 86_400_000);
    const fwBehind = new Set((await this.firmware(orgId)).flatMap((g) => g.behind.map((b) => b.id))).size;
    const changes = await this.prisma.hardwareInventoryRevision.count({ where: { asset: { organizationId: orgId }, baseline: false, collectedAt: { gte: weekAgo } } });
    const ram = s.ramGiB >= 1024 ? `${(s.ramGiB / 1024).toFixed(1)} TB` : `${Math.round(s.ramGiB)} GB`;
    const lines = [
      `Servers: ${s.servers} (${s.withInventory} read from their BMC)`,
      `CPU: ${s.sockets} sockets, ${s.cores} cores · RAM: ${ram} · Storage: ${s.storageTB} TB in ${s.driveCount} drives`,
      `Health: ${s.health.Critical} critical, ${s.health.Warning} warning, ${s.health.OK} OK`,
      `Warranty: ${s.warranty.expired} expired, ${s.warranty.expiring30 + s.warranty.expiring90} ending within 90 days, ${s.warranty.unknown} without a date`,
      `Hardware changes this week: ${changes}`,
      `Firmware: ${fwBehind} server${fwBehind === 1 ? '' : 's'} behind the newest BIOS/BMC version of their model`,
      ...(s.attention.length ? ['', 'Needs attention:', ...s.attention.slice(0, 5).map((a) => `• ${a.hostname}: ${a.problems.join(', ') || a.health}`)] : []),
    ];
    const pdf = await this.report(orgId, 'servers', 'pdf', {});
    const sent = await this.notifications.notifyOrganization(
      orgId,
      { title: `Weekly hardware report · ${org?.name ?? 'IronWatch'}`, message: lines.join('\n'), severity: 'INFO', ruleName: 'Weekly report', link: '/inventory/reports', timestamp: new Date() },
      { filename: pdf.filename, content: pdf.body as Buffer, contentType: 'application/pdf' },
    );
    if (!sent) throw new BadRequestException('No alert channel could take the report. Add a Telegram or email channel under Alerts → Channels and test it.');
    this.logger.log(`Weekly report for ${org?.name ?? orgId} sent to ${sent} channel(s)`);
    return { sent };
  }


  async report(orgId: string, type: ReportType, format: ReportFormat, filters: FleetFilters) {
    if (!REPORT_TITLES[type]) throw new BadRequestException('Unknown report');
    const { rows, inventories } = await this.load(orgId);
    const report = buildReport(type, filterRows(rows, filters), inventories);
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { name: true } });
    const filterText = Object.entries(filters)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => `${k}: ${v}`)
      .join(', ');
    const meta = { org: org?.name ?? 'Organization', generatedAt: new Date(), filters: filterText };
    const stamp = new Date().toISOString().slice(0, 10);
    const base = `ironwatch-${type}-report-${stamp}`;
    if (format === 'csv') return { body: toCsv(report), type: 'text/csv; charset=utf-8', filename: `${base}.csv` };
    if (format === 'xlsx') return { body: await toXlsx(report, meta), type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', filename: `${base}.xlsx` };
    if (format === 'pdf') return { body: await toPdf(report, meta), type: 'application/pdf', filename: `${base}.pdf` };
    throw new BadRequestException('Format must be pdf, xlsx or csv');
  }
}
