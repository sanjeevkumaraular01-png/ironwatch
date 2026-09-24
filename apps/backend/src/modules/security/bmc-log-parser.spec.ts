import { parseBmcLogEntry } from './bmc-log-parser';
import { extractIpv4, isPrivateIp, normalizeIp } from '../../common/utils/ip.util';

describe('parseBmcLogEntry', () => {
  it('reads a Dell iDRAC failed GUI login (USR0031)', () => {
    const ev = parseBmcLogEntry({
      Id: '1712',
      MessageId: 'IDRAC.2.9.USR0031',
      Message: 'Unable to log in for root from 45.148.10.22 using GUI.',
      Created: '2026-09-24T03:10:00+05:30',
    });
    expect(ev).toMatchObject({ kind: 'failed', ip: '45.148.10.22', user: 'root', via: 'GUI' });
    expect(ev!.at.toISOString()).toBe('2026-09-23T21:40:00.000Z');
  });

  it('reads a Dell iDRAC SSH lockout alert (USR0034)', () => {
    const ev = parseBmcLogEntry({
      MessageId: 'IDRAC.2.9.USR0034',
      Message: 'Login attempt alert for admin from 185.220.101.4 using SSH, IP will be blocked for 600 seconds.',
    });
    expect(ev).toMatchObject({ kind: 'failed', ip: '185.220.101.4', user: 'admin', via: 'SSH' });
  });

  it('reads a Dell iDRAC successful login (USR0030)', () => {
    const ev = parseBmcLogEntry({
      MessageId: 'IDRAC.2.9.USR0030',
      Message: 'Successfully logged in using root, from 103.99.38.10 and GUI.',
    });
    expect(ev).toMatchObject({ kind: 'success', ip: '103.99.38.10', user: 'root', via: 'GUI' });
  });

  it('reads HPE iLO login failures', () => {
    expect(parseBmcLogEntry({ Message: 'Browser login failure from: 91.92.240.7' })).toMatchObject({
      kind: 'failed',
      ip: '91.92.240.7',
      via: 'WEB',
    });
    expect(parseBmcLogEntry({ Message: 'Failed login for user Administrator from IP 198.51.100.4' })).toMatchObject({
      kind: 'failed',
      ip: '198.51.100.4',
      user: 'Administrator',
    });
  });

  it('ignores hardware events and logins without an address', () => {
    expect(parseBmcLogEntry({ Message: 'The system board Inlet temperature is less than the lower warning threshold.' })).toBeNull();
    expect(parseBmcLogEntry({ Message: 'Unable to log in for root using serial console.' })).toBeNull();
    expect(parseBmcLogEntry({ Message: '' })).toBeNull();
  });
});

describe('ip.util', () => {
  it('classifies private and public addresses', () => {
    for (const ip of ['10.12.12.1', '172.20.3.4', '192.168.1.9', '127.0.0.1', '100.64.1.1', '::1', 'fe80::1']) {
      expect(isPrivateIp(ip)).toBe(true);
    }
    for (const ip of ['103.99.38.33', '8.8.8.8', '172.32.0.1']) {
      expect(isPrivateIp(ip)).toBe(false);
    }
  });

  it('normalises IPv4-mapped IPv6 and rejects junk', () => {
    expect(normalizeIp('::ffff:203.0.113.5')).toBe('203.0.113.5');
    expect(normalizeIp('not-an-ip')).toBeNull();
    expect(normalizeIp(undefined)).toBeNull();
  });

  it('extracts the first valid IPv4 from text', () => {
    expect(extractIpv4('version 1.2.3.4567 from 300.1.1.1 then 8.8.4.4')).toBe('8.8.4.4');
    expect(extractIpv4('no address here')).toBeNull();
  });
});
