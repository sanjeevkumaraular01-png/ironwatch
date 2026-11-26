import { ipmitoolFailureMessage, ipmitoolTimeoutMs, isSessionSetupFailure } from './ipmi.service';

describe('isSessionSetupFailure', () => {
  it('recognises a session that never came up and nothing else', () => {
    expect(isSessionSetupFailure('> Error: no response from RAKP 3 message')).toBe(true);
    expect(isSessionSetupFailure('Error: Unable to establish IPMI v2 / RMCP+ session')).toBe(true);
    expect(isSessionSetupFailure('Error: Unable to establish IPMI v2 / RMCP+ session')).toBe(true);
    expect(isSessionSetupFailure('the BMC 10.12.14.172 did not finish answering within 60 s on UDP 623')).toBe(false);
    expect(isSessionSetupFailure('Error: Unable to set Chassis Power Control to On')).toBe(false);
    expect(isSessionSetupFailure('RAKP 2 HMAC is invalid')).toBe(false);
  });
});

describe('ipmitool failure messages', () => {
  const ctx = { host: '10.12.14.172', password: 'S3cret!pw', timeoutMs: 60_000 };

  it('never repeats the command line (which carries the password) when the tool was killed on the timeout', () => {
    const err = { killed: true, signal: 'SIGTERM', code: null, stderr: '', message: 'Command failed: ipmitool -I lanplus -H 127.0.0.1 -p 51214 -U admin -P S3cret!pw sdr list full' };
    const msg = ipmitoolFailureMessage(err, ctx);
    expect(msg).toContain('did not finish answering within 60 s');
    expect(msg).toContain('10.12.14.172');
    expect(msg).not.toContain('S3cret');
    expect(msg).not.toContain('Command failed');
  });

  it('uses stderr for an ordinary failure and keeps it short', () => {
    const err = { code: 1, stderr: ['Error: Unable to establish IPMI v2 / RMCP+ session', 'Error: Unable to establish IPMI v2 / RMCP+ session', 'Error: Unable to establish IPMI v2 / RMCP+ session', ''].join(String.fromCharCode(10)), message: 'Command failed: ipmitool … -P S3cret!pw power status' };
    expect(ipmitoolFailureMessage(err, ctx)).toBe('Error: Unable to establish IPMI v2 / RMCP+ session / Error: Unable to establish IPMI v2 / RMCP+ session');
  });

  it('blanks the password should it appear in the output, and falls back to the Command failed-free message', () => {
    expect(ipmitoolFailureMessage({ code: 1, stderr: 'bad password S3cret!pw rejected' }, ctx)).toBe('bad password *** rejected');
    expect(ipmitoolFailureMessage({ code: 1, stderr: '', message: 'Command failed: ipmitool -P S3cret!pw' }, ctx)).toBe('ipmitool command failed without a message');
    expect(ipmitoolFailureMessage({ code: 'ENOENT' }, ctx)).toBe('ipmitool is not installed on the server');
  });

  it('gives sensor and event-log listings a minute, single commands 30 s', () => {
    expect(ipmitoolTimeoutMs(['sdr', 'list', 'full'])).toBe(60_000);
    expect(ipmitoolTimeoutMs(['sel', 'elist'])).toBe(60_000);
    expect(ipmitoolTimeoutMs(['power', 'status'])).toBe(30_000);
  });
});
