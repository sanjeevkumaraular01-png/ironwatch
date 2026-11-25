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

  it('ignores the previous and available firmware versions a Dell iDRAC lists next to the installed one', () => {
    const fw = (id: string, name: string, version: string) => ({ id, name, version, updateable: true, state: id.startsWith('Previous') ? ('previous' as const) : id.startsWith('Available') ? ('available' as const) : ('installed' as const) });
    const dell = [
      fw('Installed-159-2.17.0__BIOS.Setup.1-1', 'BIOS', '2.17.0'),
      fw('Previous-159-2.4.3__BIOS.Setup.1-1', 'BIOS', '2.4.3'),
      fw('Available-159-2.19.0__BIOS.Setup.1-1', 'BIOS', '2.19.0'),
      fw('Installed-25227-25.5.9.0001__RAID.Integrated.1-1', 'PERC H330 Mini', '25.5.9.0001'),
    ];
    // The same read twice: nothing changed, whatever the previous and available versions say
    expect(diffInventory(inv({ firmware: dell }), inv({ firmware: dell }))).toEqual([]);
    // The installed BIOS moved on: one change, paired by Id
    const upgraded = dell.map((f) => (f.id.startsWith('Installed-159') ? { ...f, version: '2.19.0' } : f));
    expect(diffInventory(inv({ firmware: dell }), inv({ firmware: upgraded }))).toEqual([
      { component: 'Firmware', action: 'changed', item: 'BIOS', before: '2.17.0', after: '2.19.0' },
    ]);
    // An inventory stored before Ids were kept lists all three BIOS rows alike: ambiguous, so not judged
    const old = dell.map(({ name, version, updateable }) => ({ name, version, updateable }));
    expect(diffInventory(inv({ firmware: old }), inv({ firmware: dell }))).toEqual([]);
    // ...but a component with one row still is
    const oldRaidBumped = inv({ firmware: [...old.slice(0, 3), { name: 'PERC H330 Mini', version: '25.3.0.0016', updateable: true }] });
    expect(diffInventory(oldRaidBumped, inv({ firmware: dell }))).toEqual([
      { component: 'Firmware', action: 'changed', item: 'PERC H330 Mini', before: '25.3.0.0016', after: '25.5.9.0001' },
    ]);
  });

  it('does not pair firmware by Id: an HPE iLO renumbers its list between reads', () => {
    const fw = (id: string, name: string, version: string) => ({ id, name, version, updateable: true, state: 'installed' as const });
    const first = [fw('17', '480GB 6.0G SATA SSD', 'D2010380'), fw('18', '24TB 12.0G SAS HDD', 'HPD3'), fw('19', 'System ROM', 'U30 v2.80')];
    const renumbered = [fw('17', '24TB 12.0G SAS HDD', 'HPD3'), fw('18', '480GB 6.0G SATA SSD', 'D2010380'), fw('20', 'System ROM', 'U30 v2.80')];
    expect(diffInventory(inv({ firmware: first }), inv({ firmware: renumbered }))).toEqual([]);
    const flashed = renumbered.map((f) => (f.name === 'System ROM' ? { ...f, version: 'U30 v2.90' } : f));
    expect(diffInventory(inv({ firmware: first }), inv({ firmware: flashed }))).toEqual([
      { component: 'Firmware', action: 'changed', item: 'System ROM', before: 'U30 v2.80', after: 'U30 v2.90' },
    ]);
  });

  it('ignores drive placeholders without serial, model or size', () => {
    const real = before.drives;
    const stubs = Array.from({ length: 8 }, (_, i) => ({ ...real[0], id: String(i + 1), name: 'Secondary Storage Device', model: null, manufacturer: null, capacityGB: null, mediaType: null, protocol: null, serialNumber: null }));
    // A read that returned only placeholders: nothing added, and the real drive is not "removed" either
    expect(diffInventory(before, inv({ ...before, drives: stubs }))).toEqual([
      { component: 'Drive', action: 'removed', item: 'Disk 0', before: '600 GB HDD SAS Seagate ST600 S/N D1', after: null },
    ]);
    expect(diffInventory(inv({ ...before, drives: stubs }), inv({ ...before, drives: [...stubs, ...real] }))).toEqual([
      { component: 'Drive', action: 'added', item: 'Disk 0', before: null, after: '600 GB HDD SAS Seagate ST600 S/N D1' },
    ]);
    expect(diffInventory(inv({ ...before, drives: stubs }), inv({ ...before, drives: stubs }))).toEqual([]);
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

  it('tells two parts with the same name apart by their description: a new listing order is not a swap', () => {
    // ASRockRack 10.12.14.44 names both DIMMs "DIMM 0"; HPE names both power supplies "HpeServerPowerSupply"
    const a = { ...dimm('DIMM 0', '181DC474', 64), id: 'dimm-a' };
    const b = { ...dimm('DIMM 0', '17F7D74E', 64), id: 'dimm-b' };
    expect(diffInventory(inv({ memory: [a, b] }), inv({ memory: [b, a] }))).toEqual([]);
    // One of them really exchanged: removed + added, not a flip every six hours
    const c = { ...dimm('DIMM 0', 'NEW00001', 64), id: 'dimm-c' };
    const changes = diffInventory(inv({ memory: [a, b] }), inv({ memory: [a, c] }));
    expect(changes.map((x) => x.action).sort()).toEqual(['added', 'removed']);
    // A GPU that disappears is reported
    const gpu = (id: string, slot: string) => ({ id, name: 'A100', manufacturer: 'NVIDIA', model: 'A100-SXM4-40GB', memoryGiB: 40, firmware: null, serialNumber: null, partNumber: null, slot, source: 'pcie' as const, health: 'OK', state: 'Enabled' });
    expect(diffInventory(inv({ gpus: [gpu('g1', 'Slot 1'), gpu('g2', 'Slot 2')] }), inv({ gpus: [gpu('g1', 'Slot 1')] }))).toEqual([
      expect.objectContaining({ component: 'GPU', action: 'removed', item: 'A100-SXM4-40GB' }),
    ]);
  });

  it('reports a motherboard swap', () => {
    const after = inv({ ...before, board: { ...before.board!, serialNumber: 'CN999' } });
    expect(diffInventory(before, after)).toEqual([expect.objectContaining({ component: 'Board', action: 'replaced' })]);
  });
});
