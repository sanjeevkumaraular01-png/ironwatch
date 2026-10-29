import { buildTopology, MapSwitch, normPort } from './topology';
import type { SwitchPort } from './arista';

const port = (name: string, neighbor: SwitchPort['neighbor'], status: SwitchPort['status'] = 'up'): SwitchPort => ({
  name,
  description: null,
  status,
  speedMbps: 100_000,
  vlan: 120,
  mode: 'bridged',
  inBps: 1e9,
  outBps: 2e9,
  neighbor,
});
const sw = (id: string, hostname: string, ports: SwitchPort[]): MapSwitch => ({
  id,
  hostname,
  status: 'ONLINE',
  model: 'DCS-7050QX-32S',
  datacenter: 'Sector 80',
  rack: 'R1',
  collectedAt: new Date(),
  error: null,
  ports,
});

describe('network map', () => {
  it('treats Ethernet12/1 and Et12/1 as one port', () => {
    expect(normPort('Ethernet12/1')).toBe(normPort('Et12/1'));
    expect(normPort('ethernet 12/1')).toBe('et12/1');
  });

  it('links servers seen by LLDP and lists unknown neighbours', () => {
    const { links, unknown } = buildTopology(
      [
        sw('s1', 'leaf-1.webyne.local', [
          port('Ethernet10', { systemName: 'gpu-07', port: 'enp65s0f0', chassisId: 'aa', assetId: 'gpu7', hostname: 'gpu-07' }),
          port('Ethernet11', { systemName: 'mystery-box', port: 'eth0', chassisId: 'bb' }),
        ]),
      ],
      [],
    );
    expect(links).toEqual([expect.objectContaining({ switchId: 's1', port: 'Ethernet10', targetId: 'gpu7', targetPort: 'enp65s0f0', source: 'lldp' })]);
    expect(unknown).toEqual([{ switchId: 's1', port: 'Ethernet11', systemName: 'mystery-box', chassisId: 'bb', neighborPort: 'eth0' }]);
  });

  it('marks recorded cabling that LLDP confirms, and keeps records LLDP cannot see', () => {
    const { links } = buildTopology(
      [sw('s1', 'leaf-1', [port('Ethernet10', { systemName: 'gpu-07', port: 'eno1', chassisId: 'aa', assetId: 'gpu7' }), port('Ethernet12', null, 'down')])],
      [
        { assetId: 'gpu7', targetId: 's1', port: 'Et10', localPort: 'eno1' },
        { assetId: 'gpu9', targetId: 's1', port: 'Ethernet12', localPort: null },
      ],
    );
    expect(links.find((l) => l.targetId === 'gpu7')?.source).toBe('both');
    expect(links.find((l) => l.targetId === 'gpu9')).toEqual(expect.objectContaining({ port: 'Ethernet12', source: 'recorded', status: 'down' }));
  });

  it('flags a port where the switch sees another server than recorded', () => {
    const { links } = buildTopology(
      [sw('s1', 'leaf-1', [port('Ethernet10', { systemName: 'gpu-08', port: 'eno1', chassisId: 'cc', assetId: 'gpu8' })])],
      [{ assetId: 'gpu7', targetId: 's1', port: 'Ethernet10', localPort: null }],
    );
    expect(links).toHaveLength(1);
    expect(links[0]).toEqual(expect.objectContaining({ targetId: 'gpu8', mismatch: { recordedId: 'gpu7', seenId: 'gpu8' } }));
  });

  it('links two switches once although each sees the other', () => {
    const { links, unknown } = buildTopology(
      [
        sw('leaf', 'leaf-1', [port('Ethernet49/1', { systemName: 'spine-1.webyne.local', port: 'Ethernet1', chassisId: 'x' })]),
        sw('spine', 'spine-1', [port('Ethernet1', { systemName: 'leaf-1', port: 'Ethernet49/1', chassisId: 'y' })]),
      ],
      [],
    );
    expect(unknown).toEqual([]);
    expect(links).toHaveLength(1);
    expect(links[0]).toEqual(expect.objectContaining({ switchId: 'leaf', targetId: 'spine' }));
  });
});
