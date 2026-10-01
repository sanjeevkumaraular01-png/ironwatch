import { isHostOrIp } from './is-host-or-ip';

describe('isHostOrIp', () => {
  it.each(['10.12.14.4', '163.227.190.66', 'ilo-dl380.dc1.local', 'bmc01', 'fd00::5'])('accepts %s', (v) => {
    expect(isHostOrIp(v)).toBe(true);
  });

  it.each([' 10.12.14.4', '10.12.14.4 ', 'https://10.12.14.4', '10.12.14.4:443', '10.12.14.300', '10.12.14', 'a b', ''])('rejects "%s"', (v) => {
    expect(isHostOrIp(v)).toBe(false);
  });
});
