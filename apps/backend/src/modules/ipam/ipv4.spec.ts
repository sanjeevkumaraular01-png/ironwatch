import { cidrText, contains, nextFree, overlaps, parseCidr, splitCidr, toInt, toIp, usableRange, within } from './ipv4';

describe('ipv4', () => {
  it('converts addresses', () => {
    expect(toInt('163.227.190.230')).toBe(2749611750);
    expect(toIp(2749611750)).toBe('163.227.190.230');
    expect(toInt('10.0.0.256')).toBeNull();
    expect(toInt('10.0.0')).toBeNull();
  });

  it('parses and normalises blocks', () => {
    const c = parseCidr('10.12.14.77/24')!;
    expect(cidrText(c)).toBe('10.12.14.0/24');
    expect(c.size).toBe(256);
    expect(usableRange(c)).toEqual({ first: toInt('10.12.14.1'), last: toInt('10.12.14.254'), count: 254 });
    expect(usableRange(parseCidr('10.0.0.8/31')!).count).toBe(2);
    expect(parseCidr('10.0.0.0/33')).toBeNull();
    expect(parseCidr('10.0.0.0/4')).toBeNull();
    expect(parseCidr('nonsense')).toBeNull();
  });

  it('finds the next free address and checks overlap', () => {
    const c = parseCidr('192.168.1.0/29')!;
    expect(toIp(nextFree(c, new Set([toInt('192.168.1.1')!, toInt('192.168.1.2')!]))!)).toBe('192.168.1.3');
    const full = new Set(Array.from({ length: 6 }, (_, i) => c.network + 1 + i));
    expect(nextFree(c, full)).toBeNull();
    expect(contains(c, toInt('192.168.1.7')!)).toBe(true);
    expect(overlaps(parseCidr('10.0.0.0/16')!, parseCidr('10.0.5.0/24')!)).toBe(true);
    expect(overlaps(parseCidr('10.0.0.0/24')!, parseCidr('10.0.1.0/24')!)).toBe(false);
  });

  it('skips child blocks when looking for a free address, and splits a block', () => {
    const c = parseCidr('10.0.0.0/24')!;
    const child = parseCidr('10.0.0.0/26')!; // .0 – .63 belong to a child block
    expect(toIp(nextFree(c, new Set([toInt('10.0.0.64')!]), [child])!)).toBe('10.0.0.65');
    expect(within(child, c)).toBe(true);
    expect(within(c, child)).toBe(false);
    expect(within(c, c)).toBe(true);
    const parts = splitCidr(c, 26).map(cidrText);
    expect(parts).toEqual(['10.0.0.0/26', '10.0.0.64/26', '10.0.0.128/26', '10.0.0.192/26']);
    expect(splitCidr(c, 24)).toEqual([]);
    expect(splitCidr(c, 23)).toEqual([]);
  });
});
