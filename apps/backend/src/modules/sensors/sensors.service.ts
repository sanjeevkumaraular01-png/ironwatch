import { Injectable } from '@nestjs/common';
import { MetricType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access/access.service';

export type SensorKind = 'temperature' | 'fan' | 'power' | 'voltage';

const KINDS: Record<SensorKind, MetricType[]> = {
  temperature: ['CPU_TEMP', 'INLET_TEMP', 'EXHAUST_TEMP', 'AMBIENT_TEMP'],
  fan: ['FAN_SPEED'],
  power: ['POWER_USAGE', 'SYSTEM_WATTS'],
  voltage: ['VOLTAGE_12V', 'VOLTAGE_5V', 'VOLTAGE_3V3', 'BATTERY_VOLTAGE'],
};
const kindOf = (t: MetricType): SensorKind => (Object.entries(KINDS).find(([, types]) => types.includes(t))?.[0] as SensorKind) ?? 'temperature';

/** Why a reading needs a look: the BMC says so, or it is past a common limit. */
export function problem(type: MetricType, value: number, status: string | null): 'critical' | 'warning' | null {
  const s = (status ?? '').toLowerCase();
  if (s === 'critical') return 'critical';
  if (s === 'warning') return 'warning';
  if (type === 'INLET_TEMP' || type === 'AMBIENT_TEMP') return value >= 40 ? 'critical' : value >= 32 ? 'warning' : null;
  if (type === 'CPU_TEMP') return value >= 95 ? 'critical' : value >= 85 ? 'warning' : null;
  if (type === 'EXHAUST_TEMP') return value >= 70 ? 'critical' : value >= 60 ? 'warning' : null;
  if (type === 'FAN_SPEED') return value === 0 ? 'warning' : null;
  return null;
}

/** The latest sensor readings of every server (temperatures, fans, power, voltages) from the 5-minute checks. */
@Injectable()
export class SensorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  async list(orgId: string, kind?: SensorKind) {
    const assets = await this.prisma.asset.findMany({
      where: { AND: [{ organizationId: orgId }, await this.access.assetWhere()] },
      select: { id: true, hostname: true, ipAddress: true, datacenter: true, rack: true, status: true },
    });
    const byId = new Map(assets.map((a) => [a.id, a]));
    const rows = await this.prisma.metricReading.findMany({
      where: {
        assetId: { in: assets.map((a) => a.id) },
        metricType: { in: kind ? KINDS[kind] : Object.values(KINDS).flat() },
        timestamp: { gt: new Date(Date.now() - 15 * 60_000) },
      },
      select: { assetId: true, metricType: true, name: true, value: true, unit: true, status: true, timestamp: true },
      orderBy: { timestamp: 'desc' },
      take: 50_000,
    });
    const seen = new Set<string>();
    const sensors = [];
    for (const r of rows) {
      const k = `${r.assetId}|${r.metricType}|${r.name ?? ''}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const a = byId.get(r.assetId)!;
      sensors.push({
        assetId: r.assetId,
        hostname: a.hostname ?? a.ipAddress,
        location: [a.datacenter, a.rack].filter(Boolean).join(' / ') || null,
        kind: kindOf(r.metricType),
        type: r.metricType,
        name: r.name ?? r.metricType,
        value: Math.round(r.value * 10) / 10,
        unit: r.unit,
        status: r.status,
        problem: problem(r.metricType, r.value, r.status),
        at: r.timestamp,
      });
    }
    const rank = { critical: 0, warning: 1 } as Record<string, number>;
    sensors.sort((x, y) => (rank[x.problem ?? ''] ?? 2) - (rank[y.problem ?? ''] ?? 2) || (x.hostname ?? '').localeCompare(y.hostname ?? '') || x.name.localeCompare(y.name));
    const inlets = sensors.filter((s) => s.type === 'INLET_TEMP');
    return {
      sensors,
      summary: {
        servers: new Set(sensors.map((s) => s.assetId)).size,
        readings: sensors.length,
        critical: sensors.filter((s) => s.problem === 'critical').length,
        warning: sensors.filter((s) => s.problem === 'warning').length,
        hottestInlet: inlets.sort((x, y) => y.value - x.value)[0] ?? null,
        notReporting: assets.length - new Set(sensors.map((s) => s.assetId)).size,
      },
    };
  }
}
