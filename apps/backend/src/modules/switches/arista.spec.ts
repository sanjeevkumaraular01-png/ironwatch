import { matchNeighbors, parseEnvironment, parsePorts, parseSystem, portOrder } from './arista';

const status = {
  interfaceStatuses: {
    Ethernet10: { description: 'gpu-07', linkStatus: 'connected', bandwidth: 100_000_000_000, vlanInformation: { vlanId: 120, interfaceMode: 'bridged' } },
    Ethernet2: { description: '', linkStatus: 'notconnect', bandwidth: 10_000_000_000, vlanInformation: { vlanId: 1 } },
    Ethernet1: { description: 'uplink', linkStatus: 'connected', bandwidth: 100_000_000_000, vlanInformation: { interfaceMode: 'trunk' } },
    Management1: { linkStatus: 'connected', bandwidth: 1_000_000_000 },
    Ethernet3: { linkStatus: 'errdisabled' },
  },
};
const rates = { interfaces: { Ethernet10: { inBpsRate: 2.5e9, outBpsRate: 4.1e8 }, Ethernet1: { inBpsRate: 1e9, outBpsRate: 3e9 } } };
const lldp = {
  lldpNeighbors: {
    Ethernet10: { lldpNeighborInfo: [{ systemName: 'gpu-07.webyne.local', chassisId: 'AA:BB:CC:00:11:22', neighborInterfaceInfo: { interfaceId: 'enp65s0f0' } }] },
    Ethernet1: { lldpNeighborInfo: [{ systemName: 'core-sw1', chassisId: '0011.2233.4455', neighborInterfaceInfo: { interfaceId: 'Ethernet49/1' } }] },
  },
};

describe('Arista eAPI parsing', () => {
  it('reads model, serial and EOS', () => {
    expect(parseSystem({ modelName: 'DCS-7050QX-32S-T', serialNumber: 'JPE123', version: '4.28.3M', uptime: 3600, systemMacAddress: '00:1c:73:aa:bb:cc' })).toEqual({
      model: 'DCS-7050QX-32S-T',
      serial: 'JPE123',
      eos: '4.28.3M',
      uptimeSec: 3600,
      macAddress: '00:1c:73:aa:bb:cc',
    });
  });

  it('builds ports in natural order with status, speed, VLAN, traffic and neighbour', () => {
    const ports = parsePorts(status, rates, lldp);
    expect(ports.map((p) => p.name)).toEqual(['Ethernet1', 'Ethernet2', 'Ethernet3', 'Ethernet10', 'Management1']);
    const e10 = ports.find((p) => p.name === 'Ethernet10')!;
    expect(e10).toMatchObject({ status: 'up', speedMbps: 100000, vlan: 120, inBps: 2.5e9, outBps: 4.1e8, neighbor: { systemName: 'gpu-07.webyne.local', port: 'enp65s0f0' } });
    expect(ports.find((p) => p.name === 'Ethernet2')!.status).toBe('down');
    expect(ports.find((p) => p.name === 'Ethernet3')!.status).toBe('error');
    expect(portOrder('Ethernet2/1', 'Ethernet10/1')).toBeLessThan(0);
  });

  it('links neighbours to servers by MAC, else by host name', () => {
    const ports = matchNeighbors(parsePorts(status, rates, lldp), [
      { id: 'a1', hostname: 'GPU-07', macs: [] },
      { id: 'a2', hostname: 'other', macs: ['00-11-22-33-44-55'] },
    ]);
    expect(ports.find((p) => p.name === 'Ethernet10')!.neighbor).toMatchObject({ assetId: 'a1', hostname: 'GPU-07' });
    expect(ports.find((p) => p.name === 'Ethernet1')!.neighbor).toMatchObject({ assetId: 'a2' });
  });

  it('reads temperatures, fans and power supplies and flags problems', () => {
    const env = parseEnvironment(
      { tempSensors: [{ description: 'Cpu temp sensor', currentTemperature: 52, overheatThreshold: 95, hwStatus: 'ok' }, { description: 'Rear', currentTemperature: 71, overheatThreshold: 70, hwStatus: 'ok' }] },
      { fanTraySlots: [{ fans: [{ label: '1/1', status: 'ok', actualSpeed: 40 }, { label: '2/1', status: 'failed', actualSpeed: 0 }] }] },
      { powerSupplies: { '1': { modelName: 'PWR-500AC-F', state: 'ok', outputPower: 182.5 }, '2': { modelName: 'PWR-500AC-F', state: 'powerLoss', outputPower: 0 } } },
    );
    expect(env.temperatures.map((t) => t.ok)).toEqual([true, false]);
    expect(env.fans.map((f) => f.ok)).toEqual([true, false]);
    expect(env.powerSupplies).toEqual([
      { name: 'PSU 1', model: 'PWR-500AC-F', status: 'ok', watts: 182.5, ok: true },
      { name: 'PSU 2', model: 'PWR-500AC-F', status: 'powerLoss', watts: 0, ok: false },
    ]);
  });
});
