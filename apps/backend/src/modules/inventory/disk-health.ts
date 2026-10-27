import type { HwDrive, HwInventory } from './inventory.normalizer';

export type DiskRiskLevel = 'critical' | 'warning';

export interface DiskRisk {
  /** Stable per physical disk: its serial number, else its slot id */
  key: string;
  level: DiskRiskLevel;
  reason: string;
  drive: Pick<HwDrive, 'id' | 'name' | 'model' | 'serialNumber' | 'capacityGB' | 'mediaType' | 'lifeLeftPercent'>;
}

/** SSD wear: below these percentages of rated life left, warn / treat as critical. */
export const LIFE_WARN = 20;
export const LIFE_CRITICAL = 5;

/**
 * Disks that are failing or about to: the drive's own failure prediction (SMART, read by the BMC), its health,
 * and SSD wear. Absent slots are ignored.
 */
export function driveRisks(inv: Partial<HwInventory> | null | undefined): DiskRisk[] {
  const out: DiskRisk[] = [];
  for (const d of inv?.drives ?? []) {
    if (/absent/i.test(d.state ?? '')) continue;
    const reasons: Array<{ level: DiskRiskLevel; text: string }> = [];
    if (d.failurePredicted) reasons.push({ level: 'critical', text: 'the disk predicts its own failure (SMART)' });
    if (/critical/i.test(d.health ?? '')) reasons.push({ level: 'critical', text: 'health is Critical' });
    else if (/warning/i.test(d.health ?? '')) reasons.push({ level: 'warning', text: 'health is Warning' });
    if (d.lifeLeftPercent != null) {
      if (d.lifeLeftPercent <= LIFE_CRITICAL) reasons.push({ level: 'critical', text: `only ${d.lifeLeftPercent}% of its rated life left` });
      else if (d.lifeLeftPercent <= LIFE_WARN) reasons.push({ level: 'warning', text: `${d.lifeLeftPercent}% of its rated life left` });
    }
    if (!reasons.length) continue;
    const level: DiskRiskLevel = reasons.some((r) => r.level === 'critical') ? 'critical' : 'warning';
    out.push({
      key: d.serialNumber || d.id,
      level,
      reason: reasons.map((r) => r.text).join('; '),
      drive: { id: d.id, name: d.name, model: d.model, serialNumber: d.serialNumber, capacityGB: d.capacityGB, mediaType: d.mediaType, lifeLeftPercent: d.lifeLeftPercent },
    });
  }
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'critical' ? -1 : 1));
}

/** Risks that are new since the previous read, or got worse (warning → critical): only these are announced. */
export function newDiskRisks(previous: Partial<HwInventory> | null | undefined, current: Partial<HwInventory>): DiskRisk[] {
  const before = new Map(driveRisks(previous).map((r) => [r.key, r.level]));
  return driveRisks(current).filter((r) => {
    const was = before.get(r.key);
    return !was || (was === 'warning' && r.level === 'critical');
  });
}

export const describeDisk = (d: DiskRisk['drive']) =>
  [d.name ?? d.id, [d.capacityGB ? `${d.capacityGB} GB` : null, d.mediaType, d.model].filter(Boolean).join(' '), d.serialNumber ? `S/N ${d.serialNumber}` : null]
    .filter(Boolean)
    .join(' · ');
