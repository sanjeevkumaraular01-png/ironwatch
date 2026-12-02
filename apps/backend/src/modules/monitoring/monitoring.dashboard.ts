import { MetricType } from '@prisma/client';
import { problem } from '../sensors/sensors.service';

/**
 * What the Monitoring page shows per server. A BMC knows nothing about the host operating system, so
 * the figures are what the BMC itself measures: power draw, inlet and CPU temperature, fans and the
 * sensors it flags. CPU / memory use exists only where an API gives it (Proxmox nodes, vSphere hosts).
 */
export interface DashboardReading {
  metricType: MetricType;
  name: string | null;
  value: number;
  status: string | null;
  timestamp: Date;
}

export interface AssetHealth {
  /** Watts the server draws, see `systemWatts` */
  powerWatts: number | null;
  /** Hottest inlet (or ambient) sensor, °C */
  inletTempC: number | null;
  /** Hottest CPU sensor, °C */
  cpuTempC: number | null;
  fans: { total: number; stopped: number } | null;
  /** Worst thing any sensor says */
  problem: 'critical' | 'warning' | null;
  cpu: number | null;
  memory: number | null;
  lastReadingAt: Date | null;
}

export const DASHBOARD_TYPES: MetricType[] = [
  'POWER_USAGE',
  'SYSTEM_WATTS',
  'INLET_TEMP',
  'AMBIENT_TEMP',
  'CPU_TEMP',
  'EXHAUST_TEMP',
  'FAN_SPEED',
  'CPU_USAGE',
  'MEMORY_USAGE',
];

/** The collector runs every 5 min; a slow BMC behind an agent can miss one, so a reading counts for 15 */
export const DASHBOARD_WINDOW_MS = 15 * 60_000;

const TOTAL_LIKE = /total|system|chassis|consum|sys[ _-]?p(ow|w)r|board|server|node/i;
const SUPPLY_LIKE = /\bps\d|psu|supply|input/i;

/**
 * One wattage per server from what the BMC lists. Redfish gives one PowerControl figure; an IPMI SDR
 * often lists both the PSUs' inputs and a system total, and adding all of them would count the power
 * twice. A total-like sensor wins; otherwise the supplies' inputs are added; otherwise the largest reading.
 */
export function systemWatts(readings: Array<{ name: string | null; value: number }>): number | null {
  const valid = readings.filter((r) => Number.isFinite(r.value) && r.value > 0);
  if (valid.length === 0) return null;
  if (valid.length === 1) return valid[0].value;
  const totals = valid.filter((r) => TOTAL_LIKE.test(r.name ?? ''));
  if (totals.length > 0) return Math.max(...totals.map((r) => r.value));
  const supplies = valid.filter((r) => SUPPLY_LIKE.test(r.name ?? ''));
  if (supplies.length >= 2) return supplies.reduce((s, r) => s + r.value, 0);
  return Math.max(...valid.map((r) => r.value));
}

const rank = { critical: 0, warning: 1 } as Record<string, number>;
const worse = (a: AssetHealth['problem'], b: AssetHealth['problem']): AssetHealth['problem'] =>
  (rank[a ?? ''] ?? 2) <= (rank[b ?? ''] ?? 2) ? a : b;

/** Latest reading of every sensor (type + name) of one server, newest first on input. */
export function latestPerSensor(readings: DashboardReading[]): DashboardReading[] {
  const seen = new Set<string>();
  const out: DashboardReading[] = [];
  for (const r of readings) {
    const k = `${r.metricType}|${r.name ?? ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

export function summarizeAsset(readings: DashboardReading[]): AssetHealth {
  const latest = latestPerSensor(readings);
  const of = (...types: MetricType[]) => latest.filter((r) => types.includes(r.metricType));
  const max = (rows: DashboardReading[]) => (rows.length ? Math.max(...rows.map((r) => r.value)) : null);
  const round1 = (v: number | null) => (v == null ? null : Math.round(v * 10) / 10);

  const fanRows = of('FAN_SPEED');
  const inlet = of('INLET_TEMP');
  let worst: AssetHealth['problem'] = null;
  for (const r of latest) {
    if (r.metricType === 'CPU_USAGE' || r.metricType === 'MEMORY_USAGE') continue;
    worst = worse(worst, problem(r.metricType, r.value, r.status));
  }
  const watts = systemWatts(of('POWER_USAGE', 'SYSTEM_WATTS'));
  return {
    powerWatts: watts == null ? null : Math.round(watts),
    inletTempC: round1(max(inlet.length ? inlet : of('AMBIENT_TEMP'))),
    cpuTempC: round1(max(of('CPU_TEMP'))),
    fans: fanRows.length ? { total: fanRows.length, stopped: fanRows.filter((r) => problem('FAN_SPEED', r.value, r.status) != null).length } : null,
    problem: worst,
    cpu: round1(max(of('CPU_USAGE'))),
    memory: round1(max(of('MEMORY_USAGE'))),
    lastReadingAt: latest.reduce<Date | null>((m, r) => (m == null || r.timestamp > m ? r.timestamp : m), null),
  };
}

/** "On" / "on" / "poweredOn" / "PoweredOn" … from the three protocols into one word */
export function normalizePowerState(raw: string | null | undefined): 'ON' | 'OFF' | string | null {
  if (!raw) return null;
  const s = raw.toLowerCase().replace(/^powered/, '').trim();
  if (s === 'on' || s === 'poweringon') return 'ON';
  if (s === 'off' || s === 'poweringoff') return 'OFF';
  return raw.toUpperCase();
}
