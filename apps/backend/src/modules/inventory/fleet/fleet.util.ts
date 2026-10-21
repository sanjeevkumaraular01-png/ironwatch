/**
 * Fleet-wide hardware inventory: one row per server (from its asset record and the inventory the
 * BMC reported), totals, filters, rack utilization, capacity and growth forecasts.
 * Pure functions, no I/O.
 */
import type { HwDrive, HwInventory } from '../inventory.normalizer';

export type Health = 'OK' | 'Warning' | 'Critical' | 'Unknown';
export type DriveKind = 'NVMe' | 'SSD' | 'HDD' | 'Unknown';

export interface AssetLike {
  id: string;
  hostname: string | null;
  ipAddress: string | null;
  ipmiAddress: string | null;
  vendor: string | null;
  model: string | null;
  serialNumber: string | null;
  assetType: string;
  status: string;
  datacenter: string | null;
  rack: string | null;
  rackUnit: string | null;
  heightU: number | null;
  assetTag: string | null;
  purchaseDate: Date | null;
  warrantyExpiry: Date | null;
  biosVersion: string | null;
  tags: string[];
}

export interface FleetRow {
  id: string;
  hostname: string;
  ipAddress: string | null;
  bmcAddress: string | null;
  vendor: string | null;
  model: string | null;
  serialNumber: string | null;
  assetTag: string | null;
  assetType: string;
  status: string;
  datacenter: string | null;
  rack: string | null;
  rackUnit: string | null;
  heightU: number | null;
  purchaseDate: string | null;
  warrantyExpiry: string | null;
  warranty: WarrantyBucket;
  tags: string[];
  hasInventory: boolean;
  inventoryAt: string | null;
  // CPU
  cpuModel: string | null;
  cpuVendor: string | null;
  cpuGeneration: string | null;
  sockets: number;
  cores: number;
  threads: number;
  cpuMHz: number | null;
  // Memory
  ramGiB: number;
  ramType: string | null;
  ramSpeedMTs: number | null;
  dimmSlots: number;
  dimmsPopulated: number;
  dimmsEmpty: number;
  largestDimmGiB: number | null;
  // Storage
  storageGB: number;
  driveCount: number;
  drives: Record<DriveKind, number>;
  raid: string[];
  controllers: string[];
  // Network / board / firmware
  nicCount: number;
  nicsUp: number;
  biosVersion: string | null;
  bmcFirmware: string | null;
  boardModel: string | null;
  boardSerial: string | null;
  // Health of all reported components
  health: Health;
  problems: string[];
}

export type WarrantyBucket = 'expired' | 'expiring30' | 'expiring90' | 'expiring365' | 'active' | 'unknown';

const RANK: Record<Health, number> = { Unknown: 0, OK: 1, Warning: 2, Critical: 3 };
const worst = (a: Health, b: Health): Health => (RANK[b] > RANK[a] ? b : a);
const asHealth = (h: string | null | undefined): Health => (h === 'OK' || h === 'Warning' || h === 'Critical' ? h : 'Unknown');

export function driveKind(d: Pick<HwDrive, 'protocol' | 'mediaType'>): DriveKind {
  if (/nvme/i.test(d.protocol ?? '')) return 'NVMe';
  if (/ssd/i.test(d.mediaType ?? '')) return 'SSD';
  if (/hdd/i.test(d.mediaType ?? '')) return 'HDD';
  return 'Unknown';
}

export function cpuVendorOf(model: string | null, manufacturer: string | null): string | null {
  const s = `${manufacturer ?? ''} ${model ?? ''}`;
  if (/intel/i.test(s)) return 'Intel';
  if (/amd|epyc/i.test(s)) return 'AMD';
  if (/ampere/i.test(s)) return 'Ampere';
  if (/nvidia|grace/i.test(s)) return 'NVIDIA';
  return manufacturer;
}

export function warrantyBucket(expiry: Date | null, now = new Date()): WarrantyBucket {
  if (!expiry) return 'unknown';
  const days = (expiry.getTime() - now.getTime()) / 86_400_000;
  if (days < 0) return 'expired';
  if (days <= 30) return 'expiring30';
  if (days <= 90) return 'expiring90';
  if (days <= 365) return 'expiring365';
  return 'active';
}

/** Rack units a server occupies: its height, else the span written in its U field ("18-19" = 2). */
export function unitsOf(row: Pick<FleetRow, 'heightU' | 'rackUnit'>): { units: number; assumed: boolean } {
  if (row.heightU && row.heightU > 0) return { units: row.heightU, assumed: false };
  const m = row.rackUnit?.match(/^(\d{1,2})-(\d{1,2})$/);
  if (m) return { units: Math.abs(Number(m[2]) - Number(m[1])) + 1, assumed: false };
  return { units: 1, assumed: true };
}

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

export function toFleetRow(a: AssetLike, inv: Partial<HwInventory> | null, inventoryAt: Date | null, now = new Date()): FleetRow {
  const cpus = (inv?.processors ?? []).filter((p) => p.state !== 'Absent');
  const dimms = inv?.memory ?? [];
  const populated = dimms.filter((d) => d.populated);
  const drives = (inv?.drives ?? []).filter((d) => d.state !== 'Absent');
  const nics = inv?.network ?? [];
  const sys = inv?.system ?? null;

  const counts: Record<DriveKind, number> = { NVMe: 0, SSD: 0, HDD: 0, Unknown: 0 };
  for (const d of drives) counts[driveKind(d)]++;

  const raidGroups = new Map<string, number>();
  for (const v of inv?.volumes ?? []) raidGroups.set(v.raidType ?? 'Volume', (raidGroups.get(v.raidType ?? 'Volume') ?? 0) + 1);

  const problems: string[] = [];
  let health: Health = asHealth(sys?.health);
  const check = (label: string, h: string | null | undefined, present = true) => {
    if (!present) return;
    const hh = asHealth(h);
    health = worst(health, hh);
    if (hh === 'Warning' || hh === 'Critical') problems.push(`${label}: ${hh}`);
  };
  for (const p of cpus) check(p.socket ?? p.id, p.health);
  for (const d of populated) check(d.slot, d.health);
  for (const d of drives) check(d.name ?? d.id, d.health);
  for (const v of inv?.volumes ?? []) check(v.name ?? v.id, v.health);
  for (const ps of inv?.powerSupplies ?? []) check(ps.name ?? 'PSU', ps.health, ps.state !== 'Absent');
  if (!inv) health = 'Unknown';

  const ramFromDimms = round(populated.reduce((s, d) => s + (d.sizeGiB ?? 0), 0));
  const first = cpus[0];
  const typeCounts = new Map<string, number>();
  for (const d of populated) if (d.type) typeCounts.set(d.type, (typeCounts.get(d.type) ?? 0) + 1);

  return {
    id: a.id,
    hostname: a.hostname || a.ipmiAddress || a.ipAddress || a.id,
    ipAddress: a.ipAddress,
    bmcAddress: a.ipmiAddress,
    vendor: a.vendor ?? sys?.manufacturer ?? null,
    model: a.model ?? sys?.model ?? null,
    serialNumber: a.serialNumber ?? sys?.serialNumber ?? null,
    assetTag: a.assetTag,
    assetType: a.assetType,
    status: a.status,
    datacenter: a.datacenter,
    rack: a.rack,
    rackUnit: a.rackUnit,
    heightU: a.heightU,
    purchaseDate: a.purchaseDate ? a.purchaseDate.toISOString().slice(0, 10) : null,
    warrantyExpiry: a.warrantyExpiry ? a.warrantyExpiry.toISOString().slice(0, 10) : null,
    warranty: warrantyBucket(a.warrantyExpiry, now),
    tags: a.tags,
    hasInventory: !!inv,
    inventoryAt: inventoryAt ? inventoryAt.toISOString() : null,
    cpuModel: first?.model ?? sys?.processorModel ?? null,
    cpuVendor: cpuVendorOf(first?.model ?? sys?.processorModel ?? null, first?.manufacturer ?? null),
    cpuGeneration: first?.generation ?? null,
    sockets: cpus.length || sys?.processorCount || 0,
    cores: cpus.reduce((s, p) => s + (p.cores ?? 0), 0),
    threads: cpus.reduce((s, p) => s + (p.threads ?? 0), 0),
    cpuMHz: first?.maxSpeedMHz ?? null,
    ramGiB: round(ramFromDimms || sys?.totalMemoryGiB || 0),
    ramType: [...typeCounts.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null,
    ramSpeedMTs: populated.find((d) => d.speedMTs)?.speedMTs ?? null,
    dimmSlots: dimms.length,
    dimmsPopulated: populated.length,
    dimmsEmpty: dimms.length - populated.length,
    largestDimmGiB: populated.reduce<number | null>((m, d) => (d.sizeGiB && (!m || d.sizeGiB > m) ? d.sizeGiB : m), null),
    storageGB: drives.reduce((s, d) => s + (d.capacityGB ?? 0), 0),
    driveCount: drives.length,
    drives: counts,
    raid: [...raidGroups.entries()].map(([t, n]) => (n > 1 ? `${t} ×${n}` : t)),
    controllers: [...new Set((inv?.controllers ?? []).map((c) => c.model ?? c.name).filter((x): x is string => !!x))],
    nicCount: nics.length,
    nicsUp: nics.filter((n) => /up/i.test(n.linkStatus ?? '')).length,
    biosVersion: sys?.biosVersion ?? a.biosVersion,
    bmcFirmware: inv?.board?.bmcFirmware ?? null,
    boardModel: inv?.board?.model ?? null,
    boardSerial: inv?.board?.serialNumber ?? null,
    health,
    problems,
  };
}

export interface FleetFilters {
  search?: string;
  datacenter?: string;
  rack?: string;
  vendor?: string;
  model?: string;
  cpu?: string;
  ramMinGiB?: number;
  ramMaxGiB?: number;
  storageType?: DriveKind;
  health?: Health;
  warranty?: WarrantyBucket;
}

const has = (v: string | null, q?: string) => !q || (v ?? '').toLowerCase().includes(q.toLowerCase());
const same = (v: string | null, q?: string) => !q || (v ?? '').toLowerCase() === q.toLowerCase();

export function filterRows(rows: FleetRow[], f: FleetFilters): FleetRow[] {
  return rows.filter(
    (r) =>
      (!f.search || [r.hostname, r.ipAddress, r.bmcAddress, r.serialNumber, r.assetTag, r.model].some((v) => has(v, f.search))) &&
      same(r.datacenter, f.datacenter) &&
      same(r.rack, f.rack) &&
      has(r.vendor, f.vendor) &&
      has(r.model, f.model) &&
      (!f.cpu || [r.cpuModel, r.cpuGeneration, r.cpuVendor].some((v) => has(v, f.cpu))) &&
      (f.ramMinGiB === undefined || r.ramGiB >= f.ramMinGiB) &&
      (f.ramMaxGiB === undefined || r.ramGiB <= f.ramMaxGiB) &&
      (!f.storageType || r.drives[f.storageType] > 0) &&
      (!f.health || r.health === f.health) &&
      (!f.warranty || r.warranty === f.warranty),
  );
}

export function fleetTotals(rows: FleetRow[]) {
  const sum = (fn: (r: FleetRow) => number) => rows.reduce((s, r) => s + fn(r), 0);
  const count = <K extends string>(fn: (r: FleetRow) => K) => {
    const m: Partial<Record<K, number>> = {};
    for (const r of rows) m[fn(r)] = (m[fn(r)] ?? 0) + 1;
    return m;
  };
  const top = (fn: (r: FleetRow) => string | null, n = 8) =>
    [...rows.reduce((m, r) => (fn(r) ? m.set(fn(r)!, (m.get(fn(r)!) ?? 0) + 1) : m), new Map<string, number>())]
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([name, value]) => ({ name, value }));
  const drives: Record<DriveKind, number> = { NVMe: 0, SSD: 0, HDD: 0, Unknown: 0 };
  for (const r of rows) for (const k of Object.keys(drives) as DriveKind[]) drives[k] += r.drives[k];
  return {
    servers: rows.length,
    withInventory: rows.filter((r) => r.hasInventory).length,
    sockets: sum((r) => r.sockets),
    cores: sum((r) => r.cores),
    threads: sum((r) => r.threads),
    ramGiB: round(sum((r) => r.ramGiB)),
    dimmSlots: sum((r) => r.dimmSlots),
    dimmsPopulated: sum((r) => r.dimmsPopulated),
    storageTB: round(sum((r) => r.storageGB) / 1000, 2),
    driveCount: sum((r) => r.driveCount),
    drives,
    health: { OK: 0, Warning: 0, Critical: 0, Unknown: 0, ...count((r) => r.health) },
    warranty: { expired: 0, expiring30: 0, expiring90: 0, expiring365: 0, active: 0, unknown: 0, ...count((r) => r.warranty) },
    status: count((r) => r.status),
    vendors: top((r) => r.vendor),
    models: top((r) => r.model),
    cpuGenerations: top((r) => r.cpuGeneration ?? r.cpuModel),
    datacenters: top((r) => r.datacenter, 50),
    lastInventoryAt: rows.reduce<string | null>((m, r) => (r.inventoryAt && (!m || r.inventoryAt > m) ? r.inventoryAt : m), null),
  };
}

export interface RackUsage {
  datacenter: string;
  rack: string;
  capacityU: number;
  usedU: number;
  freeU: number;
  servers: number;
  assumedUnits: number;
  percent: number;
}

/** Rack utilization from the rack, U position and height entered on each server. */
export function rackUtilization(rows: FleetRow[], capacityU = 42): RackUsage[] {
  const racks = new Map<string, RackUsage>();
  for (const r of rows) {
    if (!r.rack) continue;
    const dc = r.datacenter ?? '—';
    const key = `${dc}\u0000${r.rack}`;
    const u = unitsOf(r);
    const cur = racks.get(key) ?? { datacenter: dc, rack: r.rack, capacityU, usedU: 0, freeU: capacityU, servers: 0, assumedUnits: 0, percent: 0 };
    cur.usedU += u.units;
    cur.servers++;
    if (u.assumed) cur.assumedUnits++;
    racks.set(key, cur);
  }
  return [...racks.values()]
    .map((r) => ({ ...r, freeU: Math.max(0, r.capacityU - r.usedU), percent: Math.min(100, Math.round((r.usedU / r.capacityU) * 100)) }))
    .sort((a, b) => b.percent - a.percent || a.datacenter.localeCompare(b.datacenter) || a.rack.localeCompare(b.rack, undefined, { numeric: true }));
}

/** Memory that could still be added: each empty slot filled with that server's largest installed DIMM. */
export function memoryHeadroom(rows: FleetRow[]) {
  let expandableGiB = 0;
  let emptySlots = 0;
  const perServer = rows
    .filter((r) => r.dimmsEmpty > 0 && r.largestDimmGiB)
    .map((r) => {
      const add = r.dimmsEmpty * (r.largestDimmGiB ?? 0);
      expandableGiB += add;
      emptySlots += r.dimmsEmpty;
      return { id: r.id, hostname: r.hostname, installedGiB: r.ramGiB, emptySlots: r.dimmsEmpty, dimmGiB: r.largestDimmGiB, maxGiB: round(r.ramGiB + add) };
    })
    .sort((a, b) => b.maxGiB - b.installedGiB - (a.maxGiB - a.installedGiB));
  return { expandableGiB: round(expandableGiB), emptySlots, perServer };
}

export interface SnapshotPoint {
  takenAt: Date;
  servers: number;
  cores: number;
  ramGiB: number;
  storageTB: number;
}

/**
 * Linear trend over the daily snapshots, projected 30/60/90 days ahead. Needs at least two
 * snapshots a few days apart; otherwise returns why not.
 */
export function forecast(points: SnapshotPoint[], now = new Date()) {
  const metrics = ['servers', 'cores', 'ramGiB', 'storageTB'] as const;
  const sorted = [...points].sort((a, b) => a.takenAt.getTime() - b.takenAt.getTime());
  const spanDays = sorted.length > 1 ? (sorted[sorted.length - 1].takenAt.getTime() - sorted[0].takenAt.getTime()) / 86_400_000 : 0;
  if (sorted.length < 2 || spanDays < 3) {
    return { ready: false as const, snapshots: sorted.length, spanDays: round(spanDays), message: 'IronWatch saves one inventory snapshot per day. The forecast starts once there are snapshots at least 3 days apart.' };
  }
  const t0 = sorted[0].takenAt.getTime();
  const x = sorted.map((p) => (p.takenAt.getTime() - t0) / 86_400_000);
  const nowX = (now.getTime() - t0) / 86_400_000;
  const result = {} as Record<(typeof metrics)[number], { current: number; perMonth: number; d30: number; d60: number; d90: number }>;
  for (const m of metrics) {
    const y = sorted.map((p) => p[m]);
    const n = x.length;
    const mx = x.reduce((s, v) => s + v, 0) / n;
    const my = y.reduce((s, v) => s + v, 0) / n;
    const sxx = x.reduce((s, v) => s + (v - mx) ** 2, 0);
    const slope = sxx ? x.reduce((s, v, i) => s + (v - mx) * (y[i] - my), 0) / sxx : 0;
    const at = (d: number) => round(Math.max(0, my + slope * (nowX + d - mx)), 2);
    result[m] = { current: y[n - 1], perMonth: round(slope * 30, 2), d30: at(30), d60: at(60), d90: at(90) };
  }
  return { ready: true as const, snapshots: sorted.length, spanDays: round(spanDays), metrics: result };
}

/** The comparable part of a firmware string: "U58 v2.10 (11/14/2024)" → [2, 10], "1.62 Jun 10 2024" → [1, 62]. */
export function versionParts(v: string | null | undefined): number[] | null {
  if (!v) return null;
  const m = /\d+(?:\.\d+)+/.exec(v) ?? /\d+/.exec(v);
  return m ? m[0].split('.').map(Number) : null;
}

/** Negative when a is older than b. */
export function compareVersions(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

export interface FirmwareGap {
  model: string;
  component: 'BIOS' | 'BMC';
  newest: string;
  servers: number;
  behind: Array<{ id: string; hostname: string; version: string }>;
}

/**
 * Per model, the newest BIOS and BMC firmware seen in the fleet and the servers still on older
 * versions, so updates can be planned. Models with a single server are left out (nothing to compare).
 */
export function firmwareGaps(rows: FleetRow[]): FirmwareGap[] {
  const out: FirmwareGap[] = [];
  const byModel = new Map<string, FleetRow[]>();
  for (const r of rows) {
    const model = [r.vendor, r.model].filter(Boolean).join(' ') || r.boardModel;
    if (model) byModel.set(model, [...(byModel.get(model) ?? []), r]);
  }
  for (const [model, list] of byModel) {
    for (const component of ['BIOS', 'BMC'] as const) {
      const pick = (r: FleetRow) => (component === 'BIOS' ? r.biosVersion : r.bmcFirmware);
      const known = list.map((r) => ({ r, v: pick(r), p: versionParts(pick(r)) })).filter((x): x is { r: FleetRow; v: string; p: number[] } => !!x.v && !!x.p);
      if (known.length < 2) continue;
      const newest = known.reduce((a, b) => (compareVersions(b.p, a.p) > 0 ? b : a));
      const behind = known.filter((x) => compareVersions(x.p, newest.p) < 0).map((x) => ({ id: x.r.id, hostname: x.r.hostname, version: x.v }));
      if (behind.length) out.push({ model, component, newest: newest.v, servers: known.length, behind });
    }
  }
  return out.sort((a, b) => b.behind.length - a.behind.length);
}
