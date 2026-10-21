import { ByteReader, bridgeRfbAuth } from './rfb-auth-bridge';
import { vncAuthResponse } from '../../common/utils/vnc-des';

/**
 * Plays both ends: a BMC VNC server that wants VNC authentication, and a browser (noVNC) that is
 * offered no password. Bytes each side "sends" go into the other side's reader.
 */
function harness(opts: { bmcVersion?: string; password?: string; savedPassword?: string; refuse?: string } = {}) {
  const bmc = new ByteReader();
  const browser = new ByteReader();
  const toBmc: Buffer[] = [];
  const toBrowser: Buffer[] = [];
  const challenge = Buffer.from('0123456789abcdef', 'latin1');
  const real = opts.password ?? 'Kvm2026a';

  // What the BMC sends, step by step, reacting to what it receives
  const bmcScript = async () => {
    bmc.push(Buffer.from(opts.bmcVersion ?? 'RFB 003.008\n', 'latin1'));
    await tick();
    if (opts.refuse) {
      const reason = Buffer.from(opts.refuse, 'latin1');
      const len = Buffer.alloc(4);
      len.writeUInt32BE(reason.length);
      bmc.push(Buffer.concat([Buffer.from([0]), len, reason]));
      return;
    }
    bmc.push(Buffer.from([1, 2])); // one type: VNC auth
    await tick();
    bmc.push(challenge);
    await tick();
    const answer = toBmc[toBmc.length - 1];
    const ok = answer.equals(vncAuthResponse(challenge, real));
    bmc.push(Buffer.from([0, 0, 0, ok ? 0 : 1]));
    if (!ok) {
      const r = Buffer.from('Authentication failed', 'latin1');
      const len = Buffer.alloc(4);
      len.writeUInt32BE(r.length);
      bmc.push(Buffer.concat([len, r]));
    }
  };
  const tick = () => new Promise((r) => setTimeout(r, 5));

  const run = bridgeRfbAuth({
    bmc,
    browser,
    toBmc: (b) => toBmc.push(b),
    toBrowser: (b) => {
      toBrowser.push(b);
      // The browser answers: its version, then picks security type 1 (None)
      const all = Buffer.concat(toBrowser);
      if (all.length === 12) browser.push(Buffer.from('RFB 003.008\n', 'latin1'));
      if (all.length === 14) browser.push(Buffer.from([1, 1])); // choice None, then ClientInit (shared = 1)
    },
    password: opts.savedPassword ?? real,
  });
  void bmcScript();
  return { run, bmc, browser, toBmc, toBrowser };
}

describe('VNC login bridge for shared consoles', () => {
  it('logs in to the BMC with the saved password and offers the browser no password', async () => {
    const h = harness();
    await h.run;
    expect(h.toBmc[0].toString('latin1')).toBe('RFB 003.008\n');
    expect(h.toBmc[1]).toEqual(Buffer.from([2]));
    expect(Buffer.concat(h.toBrowser)).toEqual(Buffer.concat([Buffer.from('RFB 003.008\n', 'latin1'), Buffer.from([1, 1]), Buffer.from([0, 0, 0, 0])]));
    // ClientInit the browser already sent is left over for the pass-through
    expect(h.browser.rest()).toEqual(Buffer.from([1]));
  });

  it('reports a wrong saved password with the BMC reason', async () => {
    const h = harness({ savedPassword: 'wrongpw1' });
    await expect(h.run).rejects.toThrow(/rejected the saved VNC password: Authentication failed/);
  });

  it('passes on the BMC refusing the console (e.g. its one session is taken)', async () => {
    const h = harness({ refuse: 'Too many connections' });
    await expect(h.run).rejects.toThrow('The BMC refused the console: Too many connections');
  });

  it('speaks RFB 3.3 to old BMCs', async () => {
    const bmc = new ByteReader();
    const browser = new ByteReader();
    const toBmc: Buffer[] = [];
    const challenge = Buffer.alloc(16, 7);
    const run = bridgeRfbAuth({
      bmc,
      browser,
      toBmc: (b) => toBmc.push(b),
      toBrowser: () => undefined,
      password: 'secret',
    });
    bmc.push(Buffer.from('RFB 003.003\n', 'latin1'));
    bmc.push(Buffer.from([0, 0, 0, 2]));
    bmc.push(challenge);
    await new Promise((r) => setTimeout(r, 5));
    bmc.push(Buffer.from([0, 0, 0, 0]));
    browser.push(Buffer.from('RFB 003.008\n', 'latin1'));
    browser.push(Buffer.from([1]));
    await run;
    expect(toBmc[0].toString('latin1')).toBe('RFB 003.003\n');
    expect(toBmc[1]).toEqual(vncAuthResponse(challenge, 'secret'));
  });
});
