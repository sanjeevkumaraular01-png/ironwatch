import { dimmGiB, normalizeDrive, normalizeMemory, normalizeNic, normalizeSystem, summarizeMemory } from './inventory.normalizer';

describe('inventory normalizer', () => {
  it('reads an HPE iLO DIMM and an empty iLO slot', () => {
    const dimm = normalizeMemory({
      Id: 'proc1dimm1',
      DeviceLocator: 'PROC 1 DIMM 1',
      MemoryLocation: { Socket: 1, Slot: 1 },
      CapacityMiB: 32768,
      MemoryDeviceType: 'DDR5',
      BaseModuleType: 'RDIMM',
      OperatingSpeedMhz: 4800,
      Manufacturer: 'Hynix',
      PartNumber: 'HMCG88AEBRA115N',
      SerialNumber: '80AD0123',
      RankCount: 2,
      ErrorCorrection: 'MultiBitECC',
      Status: { Health: 'OK', State: 'Enabled' },
    });
    expect(dimm).toMatchObject({
      slot: 'PROC 1 DIMM 1',
      populated: true,
      sizeGiB: 32,
      type: 'DDR5',
      moduleType: 'RDIMM',
      speedMTs: 4800,
      manufacturer: 'Hynix',
      partNumber: 'HMCG88AEBRA115N',
      health: 'OK',
    });

    const empty = normalizeMemory({ Id: 'proc1dimm2', DeviceLocator: 'PROC 1 DIMM 2', CapacityMiB: 0, Status: { State: 'Absent' } });
    expect(empty).toMatchObject({ populated: false, sizeGiB: null, state: 'Absent' });
  });

  it('reads a Dell iDRAC DIMM, using the slot location when there is no DeviceLocator', () => {
    const dimm = normalizeMemory({
      Id: 'DIMM.Socket.A1',
      MemoryLocation: { Socket: 1, Slot: 1 },
      CapacityMiB: 65536,
      MemoryDeviceType: 'DDR4',
      AllowedSpeedsMHz: [2933],
      Manufacturer: 'Samsung',
      Status: { Health: 'OK', State: 'Enabled' },
    });
    expect(dimm).toMatchObject({ slot: 'CPU 1 · Slot 1', sizeGiB: 64, type: 'DDR4', speedMTs: 2933 });
  });

  it('summarises installed memory by kind, largest group first', () => {
    const d = (size: number, type = 'DDR4', speed = 2933, mod = 'RDIMM') =>
      normalizeMemory({ Id: `${size}`, CapacityMiB: size * 1024, MemoryDeviceType: type, OperatingSpeedMhz: speed, BaseModuleType: mod, Status: { State: 'Enabled' } });
    const summary = summarizeMemory([d(32), d(32), d(32), d(64, 'DDR4', 2933, 'LRDIMM'), normalizeMemory({ Id: 'x', Status: { State: 'Absent' } })]);
    expect(summary).toBe('3 × 32 GB DDR4-2933 RDIMM + 1 × 64 GB DDR4-2933 LRDIMM');
    expect(summarizeMemory([])).toBeNull();
  });

  it('reads the system summary, a drive and a NIC', () => {
    expect(
      normalizeSystem({
        Manufacturer: 'HPE',
        Model: 'ProLiant DL380 Gen12',
        SerialNumber: 'CZ2D1234AB',
        BiosVersion: 'U58 v1.10',
        PowerState: 'On',
        ProcessorSummary: { Count: 2, Model: 'Intel(R) Xeon(R) 6530' },
        MemorySummary: { TotalSystemMemoryGiB: 512 },
        Status: { HealthRollup: 'OK', State: 'Enabled' },
      }),
    ).toMatchObject({ model: 'ProLiant DL380 Gen12', processorCount: 2, totalMemoryGiB: 512, health: 'OK' });

    expect(normalizeDrive({ Id: '0', Model: 'MZ7L3960HCJR', CapacityBytes: 960197124096, MediaType: 'SSD', Protocol: 'SATA', PredictedMediaLifeLeftPercent: 98 })).toMatchObject({
      capacityGB: 960,
      mediaType: 'SSD',
      lifeLeftPercent: 98,
    });

    expect(normalizeNic({ Id: 'NIC.1', MACAddress: 'b4:96:91:aa:bb:cc', SpeedMbps: 25000, LinkStatus: 'LinkUp', IPv4Addresses: [{ Address: '10.0.0.5' }, { Address: '0.0.0.0' }] })).toMatchObject({
      speedMbps: 25000,
      ipv4: ['10.0.0.5'],
    });
  });
});

describe('DIMM sizes', () => {
  it('snaps BMC capacities to the module size sold (iDRAC7 reports ~15,600 MiB for 16 GB)', () => {
    expect(dimmGiB(15667)).toBe(16);
    expect(dimmGiB(16384)).toBe(16);
    expect(dimmGiB(32768)).toBe(32);
    expect(dimmGiB(24576)).toBe(24);
    expect(dimmGiB(20480)).toBe(20); // not a module size: kept as reported
  });

  it('fills the module type from the part number when the BMC leaves it out', () => {
    const d = normalizeMemory({ Id: 'A1', DeviceLocator: 'DIMM A1', CapacityMiB: 15667, MemoryDeviceType: 'DDR3', PartNumber: 'M393B2G70BH0-YK0', Status: { State: 'Enabled', Health: 'OK' } });
    expect(d.sizeGiB).toBe(16);
    expect(d.moduleType).toBe('RDIMM');
  });
});
