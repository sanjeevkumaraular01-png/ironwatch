/** Where servers sit in a rack, worked out from their U field ("18" or "18-19") and height. */

export interface RackItem {
  id: string;
  rackUnit: string | null;
  heightU: number | null;
}

export interface Placed<T> {
  item: T;
  /** Lowest U the server occupies (1 = bottom) */
  bottom: number;
  units: number;
  /** Overlaps another server or sticks out of the rack */
  conflict: boolean;
}

/** Bottom U and height of a server, or null when its position is not known. */
export function position(i: Pick<RackItem, 'rackUnit' | 'heightU'>): { bottom: number; units: number } | null {
  const m = /^(\d{1,2})(?:-(\d{1,2}))?$/.exec((i.rackUnit ?? '').trim().replace(/^U\s*/i, ''));
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] ? Number(m[2]) : null;
  if (a < 1) return null;
  const bottom = b === null ? a : Math.min(a, b);
  const span = b === null ? 1 : Math.abs(b - a) + 1;
  const units = i.heightU && i.heightU > 0 ? i.heightU : span;
  return { bottom, units };
}

export function layout<T extends RackItem>(items: T[], heightU: number): { placed: Placed<T>[]; unplaced: T[]; usedU: number } {
  const placed: Placed<T>[] = [];
  const unplaced: T[] = [];
  for (const item of items) {
    const p = position(item);
    if (p) placed.push({ item, ...p, conflict: false });
    else unplaced.push(item);
  }
  for (const a of placed) {
    if (a.bottom + a.units - 1 > heightU) a.conflict = true;
    for (const b of placed) {
      if (a !== b && a.bottom < b.bottom + b.units && b.bottom < a.bottom + a.units) a.conflict = true;
    }
  }
  const used = new Set<number>();
  for (const p of placed) for (let u = p.bottom; u < p.bottom + p.units && u <= heightU; u++) used.add(u);
  // Servers without a position still take space; count their height so the percentage is not too low
  const unplacedU = unplaced.reduce((s, i) => s + (i.heightU && i.heightU > 0 ? i.heightU : 1), 0);
  return { placed: placed.sort((x, y) => y.bottom - x.bottom), unplaced, usedU: Math.min(heightU, used.size + unplacedU) };
}

/** Amps drawn at 230 V (Indian mains) for a load in watts. */
export const amps = (watts: number) => Math.round((watts / 230) * 10) / 10;
