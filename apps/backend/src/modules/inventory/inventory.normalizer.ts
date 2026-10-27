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
  /** e.g. "3rd Gen Xeon Scalable (Ice Lake)", derived from the model name */
  generation: string | null;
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
  /** The drive (its SMART data) predicts it will fail */
  failurePredicted?: boolean | null;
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
  /** VLAN ids the BMC reports for this port (often none: VLANs usually live in the OS) */
  vlanIds: number[];
}

export interface HwVolume extends HwHealth {
  id: string;
  name: string | null;
  raidType: string | null; // RAID0, RAID1, RAID5, ...
  capacityGB: number | null;
  driveIds: string[];
  controller: string | null;
}

/** Motherboard / chassis identity (the BMC's view of the board). */
export interface HwBoard {
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  partNumber: string | null;
  assetTag: string | null;
  bmcFirmware: string | null;
  bmcModel: string | null;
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
  volumes: HwVolume[];
  board: HwBoard | null;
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
    generation: cpuGeneration(str(r.Model), str(r.Manufacturer)),
  };
}

/** Sizes memory modules are sold in (GiB), including the DDR5 non-binary ones. */
const DIMM_SIZES_GIB = [0.5, 1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 512];

/**
 * DIMM size in GiB. Some BMCs (e.g. iDRAC7) report capacity in decimal-ish units, so a 16 GB module
 * arrives as ~15,600 MiB; a value within 7% of a standard module size is that size.
 */
export function dimmGiB(capacityMiB: number): number {
  const raw = capacityMiB / 1024;
  const nearest = DIMM_SIZES_GIB.reduce((best, s) => (Math.abs(s - raw) < Math.abs(best - raw) ? s : best));
  return Math.abs(nearest - raw) / nearest <= 0.07 ? nearest : round1(raw);
}

/** Module type from the part number when the BMC leaves BaseModuleType out (Samsung M393 = RDIMM, ...). */
function moduleTypeFromPart(part: string | null): string | null {
  if (!part) return null;
  const p = part.trim().toUpperCase();
  if (/^M39[23]/.test(p) || /^HM[TA]\w{4}R/.test(p) || /^MT\d+[KJ]SF.*R/.test(p)) return 'RDIMM';
  if (/^M386/.test(p) || /^HM[TA]\w{4}L/.test(p)) return 'LRDIMM';
  if (/^M391/.test(p)) return 'UDIMM (ECC)';
  if (/^M378/.test(p)) return 'UDIMM';
  return null;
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
    sizeGiB: capacityMiB ? dimmGiB(capacityMiB) : null,
    type: str(r.MemoryDeviceType),
    moduleType: str(r.BaseModuleType) ?? moduleTypeFromPart(str(r.PartNumber)),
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
    failurePredicted: typeof r.FailurePredicted === 'boolean' ? r.FailurePredicted : null,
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
    vlanIds: (() => {
      const v = obj(r.VLAN);
      const id = num(v.VLANId);
      return v.VLANEnable !== false && id !== null && id > 0 ? [id] : [];
    })(),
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

const raidFromVolumeType = (t: string | null) =>
  t === 'Mirrored' ? 'RAID1' : t === 'StripedWithParity' ? 'RAID5' : t === 'NonRedundant' ? 'RAID0' : t === 'SpannedMirrors' ? 'RAID10' : t;

export function normalizeVolume(r: R, controller: string | null): HwVolume {
  const bytes = num(r.CapacityBytes);
  const links = obj(r.Links);
  const drives = Array.isArray(links.Drives) ? (links.Drives as unknown[]) : [];
  return {
    ...health(r),
    id: str(r.Id) ?? str(r.Name) ?? 'Volume',
    name: str(r.Name) ?? str(r.DisplayName),
    raidType: str(r.RAIDType) ?? raidFromVolumeType(str(r.VolumeType)),
    capacityGB: bytes ? Math.round(bytes / 1e9) : null,
    driveIds: drives
      .map((d) => str(obj(d)['@odata.id'])?.split('/').filter(Boolean).pop() ?? null)
      .filter((d): d is string => !!d),
    controller,
  };
}

export function normalizeBoard(chassis: R, manager: R): HwBoard {
  return {
    manufacturer: str(chassis.Manufacturer),
    model: str(chassis.Model),
    serialNumber: str(chassis.SerialNumber),
    partNumber: str(chassis.PartNumber),
    assetTag: str(chassis.AssetTag),
    bmcFirmware: str(manager.FirmwareVersion),
    bmcModel: str(manager.Model),
  };
}

const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;

/** CPU family / generation from the model string (Intel Xeon, AMD EPYC, Arm); null when unknown. */
export function cpuGeneration(model: string | null, manufacturer: string | null = null): string | null {
  if (!model) return null;
  const m = model.replace(/\((R|TM)\)|®|™/gi, ' ').replace(/\s+/g, ' ');

  const epyc = m.match(/EPYC\s*(\d)(\d)(\d)(\d)/i);
  if (epyc) {
    const gen = Number(epyc[4]);
    const names: Record<number, string> = { 1: 'Naples', 2: 'Rome', 3: 'Milan', 4: epyc[1] === '8' ? 'Siena' : 'Genoa', 5: 'Turin' };
    return `${ordinal(gen)} Gen AMD EPYC${names[gen] ? ` (${names[gen]})` : ''}`;
  }
  const xeon6 = m.match(/Xeon\s*6\d{3}([PE])/i);
  if (xeon6) return xeon6[1].toUpperCase() === 'E' ? 'Xeon 6 (Sierra Forest)' : 'Xeon 6 (Granite Rapids)';

  const scalable = m.match(/Xeon\s*(?:Platinum|Gold|Silver|Bronze)\s*(\d)(\d)\d{2}/i);
  if (scalable) {
    const gen = Number(scalable[2]);
    const names: Record<number, string> = { 1: 'Skylake', 2: 'Cascade Lake', 3: 'Ice Lake', 4: 'Sapphire Rapids', 5: 'Emerald Rapids' };
    return names[gen] ? `${ordinal(gen)} Gen Xeon Scalable (${names[gen]})` : 'Xeon Scalable';
  }
  const e5 = m.match(/Xeon\s*(?:CPU\s*)?E([57])-\d{4}\w?\s*v(\d)/i);
  if (e5) {
    const names: Record<string, string> = { '2': 'Ivy Bridge', '3': 'Haswell', '4': 'Broadwell' };
    return `Xeon E${e5[1]} v${e5[2]}${names[e5[2]] ? ` (${names[e5[2]]})` : ''}`;
  }
  if (/Xeon\s*(?:CPU\s*)?E-2\d{3}/i.test(m)) return 'Xeon E-2000';
  if (/Grace/i.test(m)) return 'NVIDIA Grace (Arm)';
  if (/Ampere|Altra/i.test(m) || /Ampere/i.test(manufacturer ?? '')) return 'Ampere Altra (Arm)';
  return null;
}

export function emptyInventory(): HwInventory {
  return { system: null, processors: [], memory: [], memorySummary: null, controllers: [], drives: [], volumes: [], board: null, network: [], powerSupplies: [], firmware: [] };
}
