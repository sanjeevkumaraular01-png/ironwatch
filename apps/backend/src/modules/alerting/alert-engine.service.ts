import { Injectable, Logger, Optional } from '@nestjs/common';
import { AlertCondition, AlertRule, AlertSeverity, Asset, MetricType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { EventsGateway } from '../events/events.gateway';
import { MaintenanceService } from '../maintenance/maintenance.service';

/** A sensor status that counts as a fault: Redfish Critical / Failed, IPMI nr (non-recoverable) and nc (non-critical) */
export const CRITICAL_STATUS = /crit|fail|nr|nc/i;

const NUMERIC_CONDITIONS: AlertCondition[] = [
  'GREATER_THAN',
  'LESS_THAN',
  'EQUALS',
  'NOT_EQUALS',
  'GREATER_THAN_OR_EQUAL',
  'LESS_THAN_OR_EQUAL',
  'THRESHOLD_BREACH',
];

function compare(condition: AlertCondition, value: number, threshold: number, upper?: number | null): boolean {
  switch (condition) {
    case 'GREATER_THAN': return value > threshold;
    case 'GREATER_THAN_OR_EQUAL': return value >= threshold;
    case 'LESS_THAN': return value < threshold;
    case 'LESS_THAN_OR_EQUAL': return value <= threshold;
    case 'EQUALS': return value === threshold;
    case 'NOT_EQUALS': return value !== threshold;
    case 'THRESHOLD_BREACH': return value > threshold || (upper != null && value < upper);
    default: return false;
  }
}

function toNotificationSeverity(s: AlertSeverity): 'INFO' | 'WARNING' | 'CRITICAL' {
  return s === 'CRITICAL' || s === 'ERROR' ? 'CRITICAL' : s === 'WARNING' ? 'WARNING' : 'INFO';
}

export interface EvaluationSummary {
  evaluated: number;
  raised: number;
  resolved: number;
}

@Injectable()
export class AlertEngineService {
  private readonly logger = new Logger(AlertEngineService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly events: EventsGateway,
    @Optional() private readonly maintenance?: MaintenanceService,
  ) {}

  async evaluateOrg(orgId: string): Promise<EvaluationSummary> {
    const assets = await this.prisma.asset.findMany({ where: { organizationId: orgId, isManaged: true } });
    const rules = await this.activeRules(orgId);
    const summary: EvaluationSummary = { evaluated: 0, raised: 0, resolved: 0 };
    for (const asset of assets) {
      const r = await this.evaluateAssetWithRules(asset, rules);
      summary.evaluated += r.evaluated;
      summary.raised += r.raised;
      summary.resolved += r.resolved;
    }
    return summary;
  }

  async evaluateAsset(assetId: string): Promise<EvaluationSummary> {
    const asset = await this.prisma.asset.findUnique({ where: { id: assetId } });
    if (!asset) return { evaluated: 0, raised: 0, resolved: 0 };
    const rules = await this.activeRules(asset.organizationId);
    return this.evaluateAssetWithRules(asset, rules);
  }

  private activeRules(orgId: string) {
    return this.prisma.alertRule.findMany({ where: { organizationId: orgId, isActive: true } });
  }

  private ruleAppliesTo(rule: AlertRule, asset: Asset): boolean {
    const filters = (rule.assetFilters ?? {}) as { assetId?: string; assetType?: string };
    if (filters.assetId && filters.assetId !== asset.id) return false;
    if (filters.assetType && filters.assetType !== asset.assetType) return false;
    return true;
  }

  private async evaluateAssetWithRules(asset: Asset, rules: AlertRule[]): Promise<EvaluationSummary> {
    const summary: EvaluationSummary = { evaluated: 0, raised: 0, resolved: 0 };
    // Planned work on this server: no new alerts and no notices until the window ends
    const maintenance = rules.length ? await this.maintenance?.windowFor(asset.organizationId, asset) : null;

    for (const rule of rules) {
      if (!this.ruleAppliesTo(rule, asset)) continue;
      summary.evaluated++;

      const verdict = await this.checkRule(rule, asset);
      if (verdict === null) continue; // no data to judge

      const open = await this.prisma.alertEvent.findFirst({
        where: { ruleId: rule.id, assetId: asset.id, status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
        orderBy: { createdAt: 'desc' },
      });

      if (verdict.breached && !open) {
        if (maintenance) continue;
        const last = await this.prisma.alertEvent.findFirst({
          where: { ruleId: rule.id, assetId: asset.id },
          orderBy: { createdAt: 'desc' },
        });
        if (last && Date.now() - last.createdAt.getTime() < rule.cooldownMinutes * 60_000) continue;

        const event = await this.prisma.alertEvent.create({
          data: {
            ruleId: rule.id,
            assetId: asset.id,
            severity: rule.severity,
            message: verdict.message,
            value: verdict.value,
            threshold: rule.threshold,
          },
        });
        summary.raised++;
        this.events.emitToOrg(asset.organizationId, 'alert:new', { id: event.id, assetId: asset.id, ruleId: rule.id, severity: rule.severity });
        await this.notify(rule, asset, event.id, `${rule.name}`, verdict.message);
      } else if (!verdict.breached && open) {
        await this.prisma.alertEvent.update({
          where: { id: open.id },
          data: { status: 'RESOLVED', resolvedAt: new Date() },
        });
        summary.resolved++;
        this.events.emitToOrg(asset.organizationId, 'alert:acknowledged', { id: open.id, assetId: asset.id, status: 'RESOLVED' });
        if (rule.notifyOnResolve && !maintenance) {
          await this.notify(rule, asset, open.id, `Resolved: ${rule.name}`, `${verdict.message} (condition cleared)`, 'INFO');
        }
      }
    }

    await this.prisma.alertRule.updateMany({
      where: { id: { in: rules.map((r) => r.id) } },
      data: { lastEvaluatedAt: new Date() },
    });

    return summary;
  }

  private async checkRule(
    rule: AlertRule,
    asset: Asset,
  ): Promise<{ breached: boolean; message: string; value?: number } | null> {
    const label = asset.hostname ?? asset.ipAddress ?? asset.id;

    if (rule.condition === 'OFFLINE') {
      if (asset.status !== 'OFFLINE') return { breached: false, message: `${label} is reachable` };
      // Unreachable for less than the rule's window (minutes since the last answer): not yet. A BMC that drops
      // one or two checks behind a busy agent link would otherwise raise and clear a critical alert every hour.
      const downMinutes = asset.lastSeenAt ? Math.floor((Date.now() - asset.lastSeenAt.getTime()) / 60_000) : null;
      const waitMinutes = Math.max(0, rule.evaluationWindow ?? 0);
      if (downMinutes !== null && downMinutes < waitMinutes) {
        return { breached: false, message: `${label} has not answered for ${downMinutes} min (alert after ${waitMinutes})` };
      }
      return { breached: true, message: downMinutes === null ? `${label} is offline` : `${label} is offline (no answer for ${downMinutes} min)` };
    }

    if (rule.condition === 'STATUS_CHANGE') {
      const degraded = asset.status === 'DEGRADED' || asset.status === 'CRITICAL';
      // Say which sensor the BMC reports as failed, so the alert explains itself
      const why = degraded ? await this.faultSummary(asset.id) : '';
      return { breached: degraded, message: `${label} status is ${asset.status}${why ? `: ${why}` : ''}` };
    }

    if (!NUMERIC_CONDITIONS.includes(rule.condition) || !rule.metricType || rule.threshold == null) return null;

    const since = new Date(Date.now() - Math.max(1, rule.evaluationWindow) * 60_000);
    const metricType = rule.metricType as MetricType;
    const latest = await this.prisma.metricReading.findFirst({
      where: { assetId: asset.id, metricType, timestamp: { gte: since } },
      orderBy: { timestamp: 'desc' },
      select: { timestamp: true },
    });
    if (!latest) return null;

    // One collection stores every sensor of a type (e.g. FAN1..FAN8) with the same
    // timestamp. Judge all of them: a single failed fan must still fire the rule.
    const readings = await this.prisma.metricReading.findMany({
      where: { assetId: asset.id, metricType, timestamp: latest.timestamp },
    });
    const threshold = rule.threshold;
    const offending = readings.filter((r) => compare(rule.condition, r.value, threshold, rule.thresholdUpper));
    const lowIsBad = rule.condition === 'LESS_THAN' || rule.condition === 'LESS_THAN_OR_EQUAL';
    const pool = offending.length > 0 ? offending : readings;
    const worst = pool.reduce((a, b) => (lowIsBad ? (b.value < a.value ? b : a) : b.value > a.value ? b : a));

    const unit = worst.unit ? ` ${worst.unit}` : '';
    const sensor = readings.length > 1 && worst.name ? ` (${worst.name})` : '';
    const extra = offending.length > 1 ? `, ${offending.length} sensors affected` : '';
    return {
      breached: offending.length > 0,
      value: worst.value,
      message: `${label}: ${metricType.replace(/_/g, ' ').toLowerCase()}${sensor} is ${worst.value}${unit} (threshold ${threshold}${unit}${extra})`,
    };
  }

  private async notify(
    rule: AlertRule,
    asset: Asset,
    eventId: string,
    title: string,
    message: string,
    severityOverride?: 'INFO',
  ) {
    const notice = {
      title,
      message,
      severity: severityOverride ?? toNotificationSeverity(rule.severity),
      assetId: asset.id,
      assetHostname: asset.hostname ?? undefined,
      ruleId: rule.id,
      ruleName: rule.name,
      timestamp: new Date(),
    };
    // The IronWatch app gets every rule alert, whichever channels the rule uses
    await this.notifications.push(asset.organizationId, notice);
    if (rule.channelIds.length === 0) return;
    const channels = await this.prisma.alertChannel.findMany({
      where: { id: { in: rule.channelIds }, isActive: true },
    });

    let sent = false;
    for (const channel of channels) {
      try {
        await this.notifications.sendAlert(
          { type: channel.type, config: (channel.config ?? {}) as Record<string, unknown> },
          notice,
        );
        sent = true;
      } catch (err) {
        this.logger.warn(`Notification via ${channel.type} (${channel.name}) failed: ${err instanceof Error ? err.message : err}`);
      }
    }

    if (sent) {
      await this.prisma.alertEvent.update({ where: { id: eventId }, data: { notificationSent: true } }).catch(() => undefined);
    }
  }

  /** The sensors the BMC reported as failed in its latest reading: "P_VBAT Critical (0 V), Fan1A Critical (0 RPM)". */
  async faultSummary(assetId: string): Promise<string> {
    const latest = await this.prisma.metricReading.findFirst({ where: { assetId }, orderBy: { timestamp: 'desc' }, select: { timestamp: true } });
    if (!latest) return '';
    const readings = await this.prisma.metricReading.findMany({ where: { assetId, timestamp: latest.timestamp } });
    return readings
      .filter((r) => r.status && CRITICAL_STATUS.test(r.status))
      .slice(0, 5)
      .map((r) => `${r.name ?? r.metricType} ${r.status}${Number.isFinite(r.value) ? ` (${r.value}${r.unit ? ` ${r.unit}` : ''})` : ''}`)
      .join(', ');
  }

  /** Writes the status change to the server's event history, with why the check decided so. */
  async recordStatusChange(asset: Asset, previous: string, reason?: string) {
    const details: Prisma.InputJsonValue = { from: previous, to: asset.status, ...(reason && { reason }) };
    await this.prisma.eventLog.create({
      data: {
        assetId: asset.id,
        source: 'SYSTEM',
        severity: asset.status === 'OFFLINE' ? 'WARNING' : 'INFO',
        message: `Status changed from ${previous} to ${asset.status}${reason ? `: ${reason}` : ''}`,
        details,
      },
    });
    this.events.emitToOrg(asset.organizationId, 'asset:status', { assetId: asset.id, status: asset.status });
  }
}
