import type { HwDrive, HwFirmware, HwGpu, HwInventory, HwMemory, HwNic, HwPowerSupply } from './inventory.normalizer';

export type ChangeAction = 'added' | 'removed' | 'replaced' | 'changed';

/** One hardware difference between two inventory reads of the same server. */
export interface InventoryChange {
  component: 'Memory' | 'Processor' | 'GPU' | 'Drive' | 'Power supply' | 'Network' | 'Firmware' | 'Board';
  action: ChangeAction;
  /** Where: DIMM slot, CPU socket, drive bay, PSU name, NIC, firmware name */
  item: string;
  before: string | null;
  after: string | null;
}

type Inv = Partial<HwInventory>;
type Errors = Record<string, unknown> | null | undefined;

const join = (...parts: Array<string | number | null | undefined>) => parts.filter((p) => p !== null && p !== undefined && p !== '').join(' ');
const sn = (s: string | null | undefined) => (s ? `S/N ${s}` : null);
const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();

const dimmText = (d: HwMemory) => join(d.sizeGiB != null ? `${d.sizeGiB} GB` : null, d.type, d.moduleType, d.manufacturer, d.partNumber, sn(d.serialNumber));
const driveText = (d: HwDrive) => join(d.capacityGB != null ? `${d.capacityGB} GB` : null, d.mediaType, d.protocol, d.manufacturer, d.model, sn(d.serialNumber));
const psuText = (p: HwPowerSupply) => join(p.capacityW != null ? `${p.capacityW} W` : null, p.manufacturer, p.model, sn(p.serialNumber));
const nicText = (n: HwNic) => join(n.name, n.mac);

/**
 * Firmware versions that changed between two reads. Only the installed version counts: a Dell iDRAC lists the
 * previous and the available version of a component under the same Name, which is not a change. Entries are
 * paired by Name; the Redfish Id is no key, because HPE iLO numbers its FirmwareInventory 1, 2, 3… in whatever
 * order it enumerates this time, so the same Id is a disk firmware on one read and a NIC on the next. A Name
 * that appears more than once on either side (ten identical disks, or an inventory stored before the
 * installed/previous state was kept) is skipped, since those rows cannot be told apart.
 */
export function firmwareChanges(prev: HwFirmware[], next: HwFirmware[]): InventoryChange[] {
  const installed = (list: HwFirmware[]) => list.filter((f) => (f.state ?? 'installed') === 'installed');
  const a = installed(prev);
  const b = installed(next);
  const count = (list: HwFirmware[]) => list.reduce((m, f) => m.set(f.name, (m.get(f.name) ?? 0) + 1), new Map<string, number>());
  const dupA = count(a);
  const dupB = count(b);
  const before = new Map(a.map((f) => [f.name, f.version]));
  const out: InventoryChange[] = [];
  for (const f of b) {
    if ((dupA.get(f.name) ?? 0) > 1 || (dupB.get(f.name) ?? 0) > 1) continue;
    if (before.has(f.name) && !same(before.get(f.name), f.version)) {
      out.push({ component: 'Firmware', action: 'changed', item: f.name, before: before.get(f.name) ?? null, after: f.version });
    }
  }
  return out;
}

/** Pairs items by key and reports which appeared, disappeared or were swapped. */
function compare<T>(
  out: InventoryChange[],
  component: InventoryChange['component'],
  before: T[],
  after: T[],
  key: (x: T) => string | null,
  label: (x: T) => string,
  text: (x: T) => string,
  swapped: (a: T, b: T) => boolean,
) {
  // Parts that share a name (two DIMMs both called "DIMM 0" on ASRockRack, two HPE power supplies both
  // "HpeServerPowerSupply") are told apart by their full description, so a different listing order is
  // not a swap; a real exchange then reads as removed + added.
  const count = new Map<string, number>();
  for (const x of [...before, ...after]) {
    const k = key(x);
    if (k) count.set(k, (count.get(k) ?? 0) + 1);
  }
  const keyOf = (x: T) => {
    const k = key(x);
    return k && (count.get(k) ?? 0) > 2 ? `${k}|${text(x)}` : k;
  };
  const prev = new Map<string, T>();
  for (const x of before) {
    const k = keyOf(x);
    if (k) prev.set(k, x);
  }
  const seen = new Set<string>();
  for (const x of after) {
    const k = keyOf(x);
    if (!k) continue;
    seen.add(k);
    const old = prev.get(k);
    if (!old) out.push({ component, action: 'added', item: label(x), before: null, after: text(x) });
    else if (swapped(old, x)) out.push({ component, action: 'replaced', item: label(x), before: text(old), after: text(x) });
  }
  for (const [k, x] of prev) if (!seen.has(k)) out.push({ component, action: 'removed', item: label(x), before: text(x), after: null });
}

/**
 * Hardware differences between the previous and the new inventory of one server. Sections that
 * could not be read in either run are skipped, so a BMC timeout never looks like parts were removed.
 * A different reported size alone (BMC firmware rounding) is not a hardware change.
 */
export function diffInventory(prev: Inv, next: Inv, prevErrors?: Errors, nextErrors?: Errors): InventoryChange[] {
  const failed = (section: string) => !!(prevErrors && section in prevErrors) || !!(nextErrors && section in nextErrors);
  const out: InventoryChange[] = [];

  if (!failed('memory')) {
    const pop = (m: HwMemory[] | undefined) => (m ?? []).filter((d) => d.populated);
    compare(out, 'Memory', pop(prev.memory), pop(next.memory), (d) => d.slot, (d) => d.slot, dimmText, (a, b) =>
      a.serialNumber && b.serialNumber ? !same(a.serialNumber, b.serialNumber) : !same(a.partNumber, b.partNumber),
    );
  }

  if (!failed('processors')) {
    compare(out, 'Processor', prev.processors ?? [], next.processors ?? [], (p) => p.socket ?? p.id, (p) => p.socket ?? p.id, (p) => join(p.model, p.cores ? `${p.cores} cores` : null), (a, b) => !same(a.model, b.model));
  }

  if (!failed('processors') && !failed('pcie') && (prev.gpus || next.gpus)) {
    const key = (g: HwGpu) => (g.serialNumber ? `sn:${g.serialNumber.trim().toLowerCase()}` : `id:${g.id}`);
    compare(out, 'GPU', prev.gpus ?? [], next.gpus ?? [], key, (g) => g.model ?? g.name ?? g.id, (g) => join(g.model ?? g.name, g.memoryGiB ? `${g.memoryGiB} GB` : null, g.slot), () => false);
  }

  if (!failed('storage')) {
    // A drive is the same drive by serial number wherever it sits; without one, by its bay. A row with no
    // serial, model or size is a placeholder some BMCs return on a bad day ("Secondary Storage Device" × 8,
    // nothing else), not a drive that was fitted.
    const key = (d: HwDrive) => (d.serialNumber ? `sn:${d.serialNumber.trim().toLowerCase()}` : `bay:${d.id}`);
    const present = (d: HwDrive[] | undefined) => (d ?? []).filter((x) => x.state !== 'Absent' && (x.serialNumber || x.model || x.capacityGB != null));
    compare(out, 'Drive', present(prev.drives), present(next.drives), key, (d) => d.name ?? d.id, driveText, () => false);
  }

  if (!failed('power')) {
    const present = (p: HwPowerSupply[] | undefined) => (p ?? []).filter((x) => x.state !== 'Absent');
    compare(out, 'Power supply', present(prev.powerSupplies), present(next.powerSupplies), (p) => p.name, (p) => p.name ?? 'PSU', psuText, (a, b) =>
      !!a.serialNumber && !!b.serialNumber && !same(a.serialNumber, b.serialNumber),
    );
  }

  if (!failed('network')) {
    const key = (n: HwNic) => (n.mac ? n.mac.toLowerCase() : n.id);
    compare(out, 'Network', prev.network ?? [], next.network ?? [], key, (n) => n.name ?? n.id, nicText, () => false);
  }

  if (!failed('firmware')) {
    for (const c of firmwareChanges(prev.firmware ?? [], next.firmware ?? [])) out.push(c);
  }

  if (!failed('board') && prev.board?.serialNumber && next.board?.serialNumber && !same(prev.board.serialNumber, next.board.serialNumber)) {
    const t = (b: NonNullable<Inv['board']>) => join(b.manufacturer, b.model, b.partNumber, sn(b.serialNumber));
    out.push({ component: 'Board', action: 'replaced', item: 'Motherboard', before: t(prev.board), after: t(next.board) });
  }

  return out;
}
