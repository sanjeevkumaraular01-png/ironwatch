import { execFile } from 'child_process';
import * as dgram from 'dgram';
import * as net from 'net';

/** ICMP ping via the OS binary; resolves the RTT in ms, or null when unreachable. */
export function ping(ip: string, timeoutMs = 2000): Promise<number | null> {
  const isWin = process.platform === 'win32';
  const args = isWin
    ? ['-n', '1', '-w', String(timeoutMs), ip]
    : ['-c', '1', '-W', String(Math.max(1, Math.ceil(timeoutMs / 1000))), ip];
  const started = Date.now();
  return new Promise((resolve) => {
    execFile('ping', args, { timeout: timeoutMs + 1000, windowsHide: true }, (err, stdout) => {
      const out = String(stdout ?? '');
      // Windows ping exits 0 even for "Destination host unreachable"; a TTL only appears on a real reply
      const alive = isWin ? /TTL=/i.test(out) : !err;
      resolve(alive ? Date.now() - started : null);
    });
  });
}

/** RMCP/ASF Presence Ping on UDP 623 (or a local relay port); true when an IPMI-capable BMC answers. */
export function rmcpPing(ip: string, timeoutMs = 2000, port = 623): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.close(); } catch { /* already closed */ }
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    // RMCP header (version 6, seq 0xff, class ASF) + ASF Presence Ping (IANA 4542, type 0x80)
    const packet = Buffer.from([0x06, 0x00, 0xff, 0x06, 0x00, 0x00, 0x11, 0xbe, 0x80, 0x00, 0x00, 0x00]);
    socket.once('message', (msg) => done(msg.length >= 8 && msg[3] === 0x06));
    socket.once('error', () => done(false));
    socket.send(packet, port, ip, (err) => { if (err) done(false); });
  });
}

/** TCP connect probe; true when the port accepts a connection within the timeout. */
export function probePort(ip: string, port: number, timeoutMs = 2000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, ip);
  });
}
