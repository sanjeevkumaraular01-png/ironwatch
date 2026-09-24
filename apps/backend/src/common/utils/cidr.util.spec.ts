import { cidrContains, cidrsOverlap, ipv4ToInt, parseCidr } from './cidr.util';

describe('cidr.util', () => {
  it('parses and normalises networks', () => {
    expect(parseCidr('10.12.12.7/24')?.text).toBe('10.12.12.0/24');
    expect(parseCidr(' 172.16.0.0/12 ')?.text).toBe('172.16.0.0/12');
    expect(parseCidr('10.1.0.241')?.text).toBe('10.1.0.241/32');
  });

  it('rejects malformed input', () => {
    for (const bad of ['10.12.12/24', '10.12.12.0/33', '256.1.1.1/24', 'abc', '10.0.0.0/x', '10.0.0.0/']) {
      expect(parseCidr(bad)).toBeNull();
    }
    expect(ipv4ToInt('1.2.3')).toBeNull();
  });

  it('finds which network an address is in', () => {
    const dc = parseCidr('10.12.12.0/24')!;
    expect(cidrContains(dc, '10.12.12.1')).toBe(true);
    expect(cidrContains(dc, '10.12.12.255')).toBe(true);
    expect(cidrContains(dc, '10.12.13.1')).toBe(false);
    expect(cidrContains(dc, 'not-an-ip')).toBe(false);
  });

  it('detects overlapping site networks', () => {
    expect(cidrsOverlap(parseCidr('10.12.0.0/16')!, parseCidr('10.12.14.0/24')!)).toBe(true);
    expect(cidrsOverlap(parseCidr('10.12.12.0/24')!, parseCidr('10.12.14.0/24')!)).toBe(false);
    expect(cidrsOverlap(parseCidr('0.0.0.0/0')!, parseCidr('192.168.1.0/24')!)).toBe(true);
  });
});
