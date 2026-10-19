import { diffInventory } from './inventory.history';
import { emptyInventory, type HwInventory, type HwMemory } from './inventory.normalizer';

const dimm = (slot: string, serial: string | null, size = 16): HwMemory => ({
  id: slot, slot, populated: serial !== null, sizeGiB: serial !== null ? size : null, type: 'DDR3', moduleType: 'RDIMM', speedMTs: 1333,
  manufacturer: 'Samsung', partNumber: 'M393B2G70BH0-YK0', serialNumber: serial, rankCount: 2, ecc: null, health: 'OK', state: serial !== null ? 'Enabled' : 'Absent',
});
const inv = (patch: Partial<HwInventory>): HwInventory => ({ ...emptyInventory(), ...patch });

describe('inventory history', () => {
  const before = inv({
    memory: [dimm('DIMM A1', 'S1'), dimm('DIMM A2', 'S2'), dimm('DIMM A3', null)],
    drives: [{ id: 'Disk.Bay.0', name: 'Disk 0', model: 'ST600', manufacturer: 'Seagate', capacityGB: 600, mediaType: 'HDD', protocol: 'SAS', serialNumber: 'D1', firmware: null, lifeLeftPercent: null, health: 'OK', state: 'Enabled' }],
    firmware: [{ name: 'BIOS', version: '2.5.4', updateable: true }],
    board: { manufacturer: 'Dell Inc.', model: 'PowerEdge R620', serialNumber: 'CN747', partNumber: '0VV3F2', assetTag: null, bmcFirmware: null, bmcModel: null },
  });

  it('reports DIMMs added, removed and replaced, drives swapped and firmware updated', () => {
    const after = inv({
      memory: [dimm('DIMM A1', 'S9'), dimm('DIMM A2', null), dimm('DIMM A3', 'S3')],
      drives: [{ ...before.drives[0], id: 'Disk.Bay.0', serialNumber: 'D2' }],
      firmware: [{ name: 'BIOS', version: '2.7.1', updateable: true }],
      board: before.board,
    });
    const changes = diffInventory(before, after);
    const line = (c: (typeof changes)[number]) => `${c.component}|${c.item}|${c.action}`;
    expect(changes.map(line).sort()).toEqual(
      ['Drive|Disk 0|added', 'Drive|Disk 0|removed', 'Firmware|BIOS|changed', 'Memory|DIMM A1|replaced', 'Memory|DIMM A2|removed', 'Memory|DIMM A3|added'].sort(),
    );
    const removed = changes.find((c) => c.item === 'DIMM A2')!;
    expect(removed.before).toContain('S/N S2');
    expect(removed.before).toContain('16 GB');
    expect(changes.find((c) => c.component === 'Firmware')).toMatchObject({ before: '2.5.4', after: '2.7.1' });
  });

  it('does not treat a section the BMC failed to return as removed hardware', () => {
    const after = inv({ memory: [], drives: [], firmware: before.firmware, board: before.board });
    expect(diffInventory(before, after, {}, { memory: 'timeout', storage: 'timeout' })).toEqual([]);
  });

  it('ignores a size the BMC now reports differently for the same module', () => {
    const old = inv({ memory: [dimm('DIMM A1', 'S1', 15.3)] });
    const now = inv({ memory: [dimm('DIMM A1', 'S1', 16)] });
    expect(diffInventory(old, now)).toEqual([]);
  });

  it('reports a motherboard swap', () => {
    const after = inv({ ...before, board: { ...before.board!, serialNumber: 'CN999' } });
    expect(diffInventory(before, after)).toEqual([expect.objectContaining({ component: 'Board', action: 'replaced' })]);
  });
});
