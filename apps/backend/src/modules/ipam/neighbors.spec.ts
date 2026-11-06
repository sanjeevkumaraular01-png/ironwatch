import { fromAgentArp, normalizeMac, parseAristaArp, parseProcArp } from './neighbors';

describe('ARP tables', () => {
  it('writes every MAC spelling the same way', () => {
    expect(normalizeMac('001c.73ab.cdef')).toBe('00:1c:73:ab:cd:ef');
    expect(normalizeMac('00-1C-73-AB-CD-EF')).toBe('00:1c:73:ab:cd:ef');
    expect(normalizeMac('00:1c:73:ab:cd:ef')).toBe('00:1c:73:ab:cd:ef');
    expect(normalizeMac('00:00:00:00:00:00')).toBeNull();
    expect(normalizeMac('ff:ff:ff:ff:ff:ff')).toBeNull();
    expect(normalizeMac('not a mac')).toBeNull();
  });

  it('reads an Arista "show ip arp" answer with VLAN and port', () => {
    const entries = parseAristaArp({
      dynamicEntries: 3,
      ipV4Neighbors: [
        { hwAddress: '0050.5693.8f4e', address: '10.12.14.1', interface: 'Vlan100, Ethernet49/1', age: 0 },
        { hwAddress: 'ac1f.6b12.3456', address: '10.12.14.44', interface: 'Vlan100', age: 12 },
        { hwAddress: '0000.0000.0000', address: '10.12.14.99', interface: 'Vlan100', age: 0 }, // incomplete
        { hwAddress: 'ac1f.6b12.9999', address: 'fe80::1', interface: 'Vlan100', age: 0 }, // not IPv4
      ],
    });
    expect(entries).toEqual([
      { address: '10.12.14.1', mac: '00:50:56:93:8f:4e', interface: 'Ethernet49/1', vlan: 100 },
      { address: '10.12.14.44', mac: 'ac:1f:6b:12:34:56', interface: 'Vlan100', vlan: 100 },
    ]);
    expect(parseAristaArp(null)).toEqual([]);
  });

  it('reads /proc/net/arp and leaves incomplete entries out', () => {
    const text = [
      'IP address       HW type     Flags       HW address            Mask     Device',
      '10.12.14.1       0x1         0x2         00:1c:73:ab:cd:ef     *        eth0',
      '10.12.14.77      0x1         0x0         00:00:00:00:00:00     *        eth0',
      '10.12.14.153     0x1         0x2         3c:ec:ef:12:34:56     *        eth0',
      '',
    ].join('\n');
    expect(parseProcArp(text)).toEqual([
      { ip: '10.12.14.1', mac: '00:1c:73:ab:cd:ef', dev: 'eth0' },
      { ip: '10.12.14.153', mac: '3c:ec:ef:12:34:56', dev: 'eth0' },
    ]);
    expect(fromAgentArp(parseProcArp(text))).toEqual([
      { address: '10.12.14.1', mac: '00:1c:73:ab:cd:ef', interface: 'eth0', vlan: null },
      { address: '10.12.14.153', mac: '3c:ec:ef:12:34:56', interface: 'eth0', vlan: null },
    ]);
  });
});
