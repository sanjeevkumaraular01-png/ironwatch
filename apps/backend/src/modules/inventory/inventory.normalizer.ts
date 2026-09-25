/**
 * Turns vendor Redfish resources (Dell iDRAC, HPE iLO, Supermicro, Lenovo, OpenBMC) into one
 * inventory shape. Pure functions: no I/O, easy to test with captured BMC responses.
 */

type R = Record<string, unknown>;

export interface HwHealth {
  health: string | null; // OK | Warning | Critical
  state: string | null; // Enabled | Absent | Disabled ...
}

export interface HwSystem extends HwHealth {
  manufacturer: string | null;
  model: string | null;
  sku: string | null;
  serialNumber: string | null;
  uuid: string | null;
  assetTag: string | null;
  hostName: string | null;
  biosVersion: string | null;
  powerState: string | null;
  processorCount: number | null;
  processorModel: string | null;
  totalMemoryGiB: number | null;
}

export interface HwProcessor extends HwHealth {
  id: string;
  socket: string | null;
  manufacturer: string | null;
  model: string | null;
  cores: number | null;
  threads: number | null;
  maxSpeedMHz: number | null;
}

export interface HwMemory extends HwHealth {
  id: string;
  slot: string;
  populated: boolean;
  sizeGiB: number | null;
  type: string | null; // DDR4, DDR5
  moduleType: string | null; // RDIMM, LRDIMM
  speedMTs: number | null;
  manufacturer: string | null;
  partNumber: string | null;
  serialNumber: string | null;
  rankCount: number | null;
  ecc: string | null;
}

export interface HwDrive extends HwHealth {
  id: string;
  name: string | null;
  model: string | null;
  manufacturer: string | null;
  capacityGB: number | null;
  mediaType: string | null; // HDD | SSD
  protocol: string | null; // SATA | SAS | NVMe
  serialNumber: string | null;
  firmware: string | null;
  lifeLeftPercent: number | null;
}

export interface HwController extends HwHealth {
  id: string;
  name: string | null;
  model: string | null;
  firmware: string | null;
}

export interface HwNic extends HwHealth {
  id: string;
  name: string | null;
  mac: string | null;
  speedMbps: number | null;
  linkStatus: string | null;
  ipv4: string[];
}

export interface HwPowerSupply extends HwHealth {
  name: string | null;
  model: string | null;
  manufacturer: string | null;
  capacityW: number | null;
  serialNumber: string | null;
  firmware: string | null;
}

export interface HwFirmware {
  name: string;
  version: string | null;
  updateable: boolean | null;
}

export interface HwInventory {
  system: HwSystem | null;
  processors: HwProcessor[];
  memory: HwMemory[];
  memorySummary: string | null; // "12 × 32 GB DDR4-2933 RDIMM"
  controllers: HwController[];
  drives: HwDrive[];
  network: HwNic[];
  powerSupplies: HwPowerSupply[];
  firmware: HwFirmware[];
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && !Number.isNaN(Number(v)) ? Number(v) : null);
const obj = (v: unknown): R => (v && typeof v === 'object' ? (v as R) : {});
const round1 = (n: number) => Math.round(n * 10) / 10;

function health(r: R): HwHealth {
  const s = obj(r.Status);
  return { health: str(s.HealthRollup) ?? str(s.Health), state: str(s.State) };
}

export function normalizeSystem(r: R): HwSystem {
  const ps = obj(r.ProcessorSummary);
  const ms = obj(r.MemorySummary);
  return {
    ...health(r),
    manufacturer: str(r.Manufacturer),
    model: str(r.Model),
    sku: str(r.SKU),
    serialNumber: str(r.SerialNumber),
    uuid: str(r.UUID),
    assetTag: str(r.AssetTag),
    hostName: str(r.HostName),
    biosVersion: str(r.BiosVersion),
    powerState: str(r.PowerState),
    processorCount: num(ps.Count),
    processorModel: str(ps.Model),
    totalMemoryGiB: num(ms.TotalSystemMemoryGiB),
  };
}

export function normalizeProcessor(r: R): HwProcessor {
  return {
    ...health(r),
    id: str(r.Id) ?? str(r.Name) ?? 'CPU',
    socket: str(r.Socket) ?? str(r.Name),
    manufacturer: str(r.Manufacturer),
    model: str(r.Model),
    cores: num(r.TotalCores),
    threads: num(r.TotalThreads),
    maxSpeedMHz: num(r.MaxSpeedMHz) ?? num(r.OperatingSpeedMHz),
  };
}

export function normalizeMemory(r: R): HwMemory {
  const loc = obj(r.MemoryLocation);
  const capacityMiB = num(r.CapacityMiB) ?? (num(r.SizeMB) ?? null);
  const locText =
    loc.Socket !== undefined || loc.Slot !== undefined
      ? `CPU ${loc.Socket ?? '?'} · Slot ${loc.Slot ?? '?'}`
      : null;
  const h = health(r);
  const populated = h.state !== 'Absent' && (capacityMiB ?? 0) > 0;
  const allowed = Array.isArray(r.AllowedSpeedsMHz) ? num(r.AllowedSpeedsMHz[0]) : null;
  return {
    ...h,
    id: str(r.Id) ?? str(r.Name) ?? 'DIMM',
    slot: str(r.DeviceLocator) ?? locText ?? str(r.Name) ?? str(r.Id) ?? 'DIMM',
    populated,
    sizeGiB: capacityMiB ? round1(capacityMiB / 1024) : null,
    type: str(r.MemoryDeviceType),
    moduleType: str(r.BaseModuleType),
    speedMTs: num(r.OperatingSpeedMhz) ?? num(r.OperatingSpeedMHz) ?? allowed,
    manufacturer: str(r.Manufacturer),
    partNumber: str(r.PartNumber),
    serialNumber: str(r.SerialNumber),
    rankCount: num(r.RankCount),
    ecc: str(r.ErrorCorrection),
  };
}

/** "12 × 32 GB DDR4-2933 RDIMM + 4 × 64 GB DDR4-2933 LRDIMM" */
export function summarizeMemory(dimms: HwMemory[]): string | null {
  const groups = new Map<string, number>();
  for (const d of dimms.filter((m) => m.populated)) {
    const label = [
      d.sizeGiB !== null ? `${d.sizeGiB} GB` : '? GB',
      d.type && d.speedMTs ? `${d.type}-${d.speedMTs}` : d.type ?? (d.speedMTs ? `${d.speedMTs} MT/s` : null),
      d.moduleType,
    ]
      .filter(Boolean)
      .join(' ');
    groups.set(label, (groups.get(label) ?? 0) + 1);
  }
  if (groups.size === 0) return null;
  return [...groups.entries()].sort((a, b) => b[1] - a[1]).map(([label, n]) => `${n} × ${label}`).join(' + ');
}

export function normalizeController(r: R, fallbackId: string): HwController {
  return { ...health(r), id: str(r.MemberId) ?? str(r.Id) ?? fallbackId, name: str(r.Name), model: str(r.Model), firmware: str(r.FirmwareVersion) };
}

export function normalizeDrive(r: R): HwDrive {
  const bytes = num(r.CapacityBytes);
  return {
    ...health(r),
    id: str(r.Id) ?? str(r.Name) ?? 'Drive',
    name: str(r.Name),
    model: str(r.Model),
    manufacturer: str(r.Manufacturer),
    capacityGB: bytes ? Math.round(bytes / 1e9) : null,
    mediaType: str(r.MediaType),
    protocol: str(r.Protocol),
    serialNumber: str(r.SerialNumber),
    firmware: str(r.Revision) ?? str(r.FirmwareVersion),
    lifeLeftPercent: num(r.PredictedMediaLifeLeftPercent),
  };
}

export function normalizeNic(r: R): HwNic {
  const ipv4 = (Array.isArray(r.IPv4Addresses) ? r.IPv4Addresses : [])
    .map((a) => str(obj(a).Address))
    .filter((a): a is string => !!a && a !== '0.0.0.0');
  return {
    ...health(r),
    id: str(r.Id) ?? str(r.Name) ?? 'NIC',
    name: str(r.Name) ?? str(r.Description),
    mac: str(r.MACAddress) ?? str(r.PermanentMACAddress),
    speedMbps: num(r.SpeedMbps),
    linkStatus: str(r.LinkStatus),
    ipv4,
  };
}

export function normalizePowerSupply(r: R): HwPowerSupply {
  return {
    ...health(r),
    name: str(r.Name) ?? str(r.MemberId),
    model: str(r.Model),
    manufacturer: str(r.Manufacturer),
    capacityW: num(r.PowerCapacityWatts) ?? num(obj(r.InputRanges).OutputWattage),
    serialNumber: str(r.SerialNumber),
    firmware: str(r.FirmwareVersion),
  };
}

export function normalizeFirmware(r: R): HwFirmware | null {
  const name = str(r.Name) ?? str(r.Id);
  if (!name) return null;
  return { name, version: str(r.Version), updateable: typeof r.Updateable === 'boolean' ? r.Updateable : null };
}

export function emptyInventory(): HwInventory {
  return { system: null, processors: [], memory: [], memorySummary: null, controllers: [], drives: [], network: [], powerSupplies: [], firmware: [] };
}
