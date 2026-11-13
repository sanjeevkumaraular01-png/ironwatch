import { macVendor } from './oui';

describe('MAC vendor lookup', () => {
  it('names the makers that matter in a data centre, in any MAC spelling', () => {
    expect(macVendor('18:66:da:12:34:56')).toBe('Dell');
    expect(macVendor('AC-1F-6B-00-11-22')).toBe('Supermicro');
    expect(macVendor('001c.73ab.cdef')).toBe('Arista');
    expect(macVendor('94:18:82:aa:bb:cc')).toBe('HPE / HP');
    expect(macVendor('00:50:56:9a:bb:cc')).toBe('VMware');
  });

  it('calls a locally administered address virtual and knows nothing about the rest', () => {
    expect(macVendor('02:42:ac:11:00:02')).toBe('virtual (locally administered)'); // Docker
    expect(macVendor('bc:24:11:aa:bb:cc')).toBe('Proxmox'); // listed makers win over the bit
    expect(macVendor('00:11:22:33:44:55')).toBeNull();
    expect(macVendor('not a mac')).toBeNull();
  });
});
