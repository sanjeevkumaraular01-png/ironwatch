import { bmcHostOf, impliedAddresses } from './bmc-host';

describe('bmc-host', () => {
  it('a device named by a private IP has that IP as its BMC; a public one as its host address', () => {
    expect(impliedAddresses({ hostname: '10.12.14.153' })).toEqual({ hostname: '10.12.14.153', ipmiAddress: '10.12.14.153' });
    expect(impliedAddresses({ hostname: '103.118.182.128', ipAddress: null })).toEqual({ hostname: '103.118.182.128', ipAddress: '103.118.182.128' });
    expect(impliedAddresses({ hostname: 'gpu-07', ipAddress: null })).toEqual({ hostname: 'gpu-07', ipAddress: null });
    expect(impliedAddresses({ hostname: '10.12.14.153', ipmiAddress: '10.12.14.96' })).toEqual({ hostname: '10.12.14.153', ipmiAddress: '10.12.14.96' });
  });

  it('resolves the host from the BMC, the host IP or an IP name, trimming stray spaces', () => {
    expect(bmcHostOf({ ipmiAddress: ' 10.12.14.96 ', ipAddress: '1.2.3.4' })).toBe('10.12.14.96');
    expect(bmcHostOf({ ipmiAddress: '', ipAddress: '1.2.3.4' })).toBe('1.2.3.4');
    expect(bmcHostOf({ hostname: '10.12.14.153', ipmiAddress: null, ipAddress: null })).toBe('10.12.14.153');
    expect(bmcHostOf({ hostname: 'gpu-07', ipmiAddress: null, ipAddress: null })).toBeUndefined();
  });
});
