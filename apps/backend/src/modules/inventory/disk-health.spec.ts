import { driveRisks, newDiskRisks } from './disk-health';

const disk = (over: Record<string, unknown>) => ({ id: 'Disk.0', name: 'Disk 0', model: 'ST600', manufacturer: null, capacityGB: 600, mediaType: 'HDD', protocol: 'SAS', serialNumber: 'S1', firmware: null, lifeLeftPercent: null, health: 'OK', state: 'Enabled', ...over });

describe('disk health', () => {
  it('flags failure prediction, bad health and SSD wear, ignores empty slots and healthy disks', () => {
    const risks = driveRisks({
      drives: [
        disk({ id: 'a', serialNumber: 'A', failurePredicted: true }),
        disk({ id: 'b', serialNumber: 'B', health: 'Warning' }),
        disk({ id: 'c', serialNumber: 'C', mediaType: 'SSD', lifeLeftPercent: 15 }),
        disk({ id: 'd', serialNumber: 'D', mediaType: 'SSD', lifeLeftPercent: 3 }),
        disk({ id: 'e', serialNumber: 'E', health: 'Critical', state: 'Absent' }),
        disk({ id: 'f', serialNumber: 'F' }),
      ] as never,
    });
    expect(risks.map((r) => [r.key, r.level])).toEqual([
      ['A', 'critical'],
      ['D', 'critical'],
      ['B', 'warning'],
      ['C', 'warning'],
    ]);
    expect(risks[0].reason).toContain('predicts its own failure');
  });

  it('announces only new risks and ones that got worse', () => {
    const before = { drives: [disk({ serialNumber: 'A', health: 'Warning' }), disk({ id: 'x', serialNumber: 'B', mediaType: 'SSD', lifeLeftPercent: 18 })] } as never;
    const after = { drives: [disk({ serialNumber: 'A', health: 'Critical' }), disk({ id: 'x', serialNumber: 'B', mediaType: 'SSD', lifeLeftPercent: 17 }), disk({ id: 'y', serialNumber: 'C', failurePredicted: true })] } as never;
    expect(newDiskRisks(before, after).map((r) => r.key)).toEqual(['A', 'C']);
    expect(newDiskRisks(after, after)).toEqual([]);
  });
});
