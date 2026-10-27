import { Injectable, Logger, Optional } from '@nestjs/common';
import { Tracked } from '../../common/ops/ops-registry';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MaintenanceService } from '../maintenance/maintenance.service';
import type { HwInventory } from './inventory.normalizer';
import { describeDisk, newDiskRisks } from './disk-health';
import type { InventoryChange } from './inventory.history';

/** Days before the warranty end on which IronWatch reminds (0 = the day it ends). */
export const WARRANTY_REMINDER_DAYS = [90, 30, 7, 1, 0];

const DAY_MS = 86_400_000;

/** Whole days from today (IST calendar day) until the warranty end; negative once it has passed. */
export function daysUntil(expiry: Date, now = new Date()): number {
  const ist = (d: Date) => Math.floor((d.getTime() + 5.5 * 3_600_000) / DAY_MS);
  return ist(expiry) - ist(now);
}

/** Servers whose warranty reminder is due today. */
export function warrantyDue<T extends { warrantyExpiry: Date | null }>(assets: T[], now = new Date()): Array<T & { daysLeft: number }> {
  return assets
    .filter((a) => a.warrantyExpiry)
    .map((a) => ({ ...a, daysLeft: daysUntil(a.warrantyExpiry!, now) }))
    .filter((a) => WARRANTY_REMINDER_DAYS.includes(a.daysLeft))
    .sort((a, b) => a.daysLeft - b.daysLeft);
}

export function describeChange(c: InventoryChange): string {
  const what = `${c.component} ${c.item}`;
  if (c.action === 'added') return `➕ ${what} added: ${c.after}`;
  if (c.action === 'removed') return `➖ ${what} removed (was ${c.before})`;
  if (c.action === 'replaced') return `🔄 ${what} replaced: ${c.before} → ${c.after}`;
  return `⬆️ ${what}: ${c.before ?? '?'} → ${c.after ?? '?'}`;
}

/** Tells people when a server's parts change and when warranties run out (alert channels + event log). */
@Injectable()
export class HardwareAlertsService {
  private readonly logger = new Logger(HardwareAlertsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly maintenance?: MaintenanceService,
  ) {}

  /** After an inventory read found different hardware than the read before. */
  async hardwareChanged(orgId: string, assetId: string, hostname: string, changes: InventoryChange[]) {
    if (!changes.length) return;
    const lost = changes.some((c) => c.action === 'removed' || c.action === 'replaced');
    const lines = changes.slice(0, 12).map(describeChange);
    if (changes.length > 12) lines.push(`… and ${changes.length - 12} more (Hardware tab → History)`);
    const message = lines.join('\n');
    await this.prisma.eventLog
      .create({
        data: {
          assetId,
          source: 'SYSTEM',
          severity: lost ? 'WARNING' : 'INFO',
          message: `Hardware changed: ${changes.length} change${changes.length === 1 ? '' : 's'} (${changes.map((c) => `${c.item} ${c.action}`).slice(0, 4).join(', ')}${changes.length > 4 ? ', …' : ''})`,
          details: { changes } as unknown as Prisma.InputJsonValue,
        },
      })
      .catch((e) => this.logger.warn(`Event log for hardware change failed: ${e}`));
    // Parts changed during planned work are expected: recorded above, not announced
    const facts = this.maintenance
      ? await this.prisma.asset.findUnique({ where: { id: assetId }, select: { id: true, customerId: true, datacenter: true, rack: true, tags: true } })
      : null;
    if (facts && (await this.maintenance?.windowFor(orgId, facts))) {
      this.logger.log(`Hardware change on ${hostname} during maintenance: not announced`);
      return;
    }
    const sent = await this.notifications.notifyOrganization(orgId, {
      title: `Hardware changed on ${hostname}`,
      message,
      severity: lost ? 'WARNING' : 'INFO',
      assetId,
      assetHostname: hostname,
      ruleName: 'Hardware change',
      timestamp: new Date(),
    });
    this.logger.log(`Hardware change on ${hostname}: ${changes.length} change(s), sent to ${sent} channel(s)`);
  }

  /** After an inventory read: announce disks that started failing or wearing out since the read before. */
  async diskRisks(orgId: string, assetId: string, hostname: string, previous: Partial<HwInventory> | undefined, current: Partial<HwInventory>) {
    const fresh = newDiskRisks(previous ?? null, current);
    if (!fresh.length) return 0;
    const critical = fresh.some((r) => r.level === 'critical');
    const lines = fresh.map((r) => `${r.level === 'critical' ? '🔴' : '🟠'} ${describeDisk(r.drive)}: ${r.reason}`);
    await this.prisma.eventLog
      .create({
        data: {
          assetId,
          source: 'SYSTEM',
          severity: critical ? 'CRITICAL' : 'WARNING',
          message: `Disk ${critical ? 'failing' : 'wearing out'}: ${fresh.map((r) => `${r.drive.name ?? r.drive.id} (${r.reason})`).join(', ')}`,
          details: { disks: fresh } as unknown as Prisma.InputJsonValue,
        },
      })
      .catch((e) => this.logger.warn(`Event log for disk risk failed: ${e}`));
    // Planned work (e.g. the disk is being replaced): recorded, not announced
    const facts = this.maintenance ? await this.prisma.asset.findUnique({ where: { id: assetId }, select: { id: true, customerId: true, datacenter: true, rack: true, tags: true } }) : null;
    if (facts && (await this.maintenance?.windowFor(orgId, facts))) return 0;
    return this.notifications.notifyOrganization(orgId, {
      title: `${critical ? 'Disk failing' : 'Disk wearing out'} on ${hostname}`,
      message: [...lines, critical ? 'Replace it soon and check that the data is backed up / the RAID can rebuild.' : 'Plan a replacement.'].join('\n'),
      severity: critical ? 'CRITICAL' : 'WARNING',
      assetId,
      assetHostname: hostname,
      ruleName: 'Disk health',
      timestamp: new Date(),
    });
  }

  /** Every morning at 09:00 IST: warranties ending in 90, 30, 7, 1 days or today, one message per organization. */
  @Cron('0 30 3 * * *')
  @Tracked('Warranty reminders', 'daily 09:00 IST')
  async warrantyReminders(now = new Date()) {
    const assets = await this.prisma.asset.findMany({
      where: { warrantyExpiry: { not: null } },
      select: { id: true, hostname: true, ipAddress: true, serialNumber: true, warrantyExpiry: true, organizationId: true },
    });
    const due = warrantyDue(assets, now);
    const byOrg = new Map<string, typeof due>();
    for (const a of due) byOrg.set(a.organizationId, [...(byOrg.get(a.organizationId) ?? []), a]);
    for (const [orgId, list] of byOrg) {
      const lines = list.map((a) => {
        const when = a.daysLeft === 0 ? 'ends TODAY' : `ends in ${a.daysLeft} day${a.daysLeft === 1 ? '' : 's'}`;
        return `• ${a.hostname ?? a.ipAddress ?? a.id}${a.serialNumber ? ` (S/N ${a.serialNumber})` : ''}: ${when}, ${a.warrantyExpiry!.toISOString().slice(0, 10)}`;
      });
      await this.notifications.notifyOrganization(orgId, {
        title: `Warranty: ${list.length} server${list.length === 1 ? '' : 's'} need${list.length === 1 ? 's' : ''} renewal`,
        message: lines.join('\n'),
        severity: list.some((a) => a.daysLeft <= 7) ? 'WARNING' : 'INFO',
        ruleName: 'Warranty reminder',
        timestamp: now,
      });
    }
    if (due.length) this.logger.log(`Warranty reminders: ${due.length} server(s) in ${byOrg.size} organization(s)`);
  }
}
