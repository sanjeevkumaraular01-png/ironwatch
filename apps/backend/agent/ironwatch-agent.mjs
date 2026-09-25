#!/usr/bin/env node
/**
 * Webyne IronWatch DC Agent
 *
 * Runs inside a data center (Yotta, CtrlS, NTT, Iron Mountain, ...) on any machine that can reach
 * the BMC network. It dials OUT to IronWatch over one WebSocket (HTTPS port 443), so the DC needs
 * no VPN, no port forwarding and no firewall change. IronWatch asks it to open TCP connections to
 * BMCs (Redfish 443, VNC 5900/5901) and it relays the bytes. It only connects to the networks you
 * allow with ALLOW_NETWORKS.
 *
 * Requirements: Node.js 22 or newer. No other dependencies.
 *
 * Usage:
 *   IRONWATCH_URL=https://ironwatch.example.com \
 *   AGENT_TOKEN=iwa_xxxxx \
 *   ALLOW_NETWORKS=10.12.12.0/24,10.11.12.0/24 \
 *   node ironwatch-agent.mjs
 *
 * Optional: AGENT_INSECURE_TLS=1 when IronWatch uses a self-signed certificate.
 */
import net from 'node:net';
import os from 'node:os';

const VERSION = '1.0.0';

// ── Configuration (environment variables, or --url / --token / --allow flags) ─────────────────
const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const BASE_URL = (flag('url') ?? process.env.IRONWATCH_URL ?? '').trim().replace(/\/+$/, '');
const TOKEN = (flag('token') ?? process.env.AGENT_TOKEN ?? '').trim();
const ALLOW = (flag('allow') ?? process.env.ALLOW_NETWORKS ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

if (process.env.AGENT_INSECURE_TLS === '1') process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

function fail(msg) {
  console.error(`[ironwatch-agent] ${msg}`);
  process.exit(1);
}
if (typeof WebSocket === 'undefined') fail(`Node.js 22 or newer is required (this is ${process.version}).`);
if (!/^https?:\/\//.test(BASE_URL)) fail('Set IRONWATCH_URL, e.g. https://ironwatch.example.com');
if (!TOKEN) fail('Set AGENT_TOKEN (shown in IronWatch when you added this agent).');
if (ALLOW.length === 0) fail('Set ALLOW_NETWORKS to the BMC networks of this DC, e.g. 10.12.12.0/24,10.11.12.0/24');

const WS_URL = `${BASE_URL.replace(/^http/, 'ws')}/agent/ws`;

// ── Which addresses this agent may connect to ─────────────────────────────────────────────────
const toInt = (ip) => ip.split('.').reduce((n, p) => n * 256 + Number(p), 0) >>> 0;
const nets = ALLOW.map((c) => {
  const [ip, bits = '32'] = c.split('/');
  if (net.isIP(ip) !== 4 || !/^\d{1,2}$/.test(bits) || Number(bits) > 32) fail(`ALLOW_NETWORKS: "${c}" is not an IPv4 network`);
  const mask = Number(bits) === 0 ? 0 : (0xffffffff << (32 - Number(bits))) >>> 0;
  return { net: (toInt(ip) & mask) >>> 0, mask };
});
const allowed = (host) => net.isIP(host) === 4 && nets.some((n) => ((toInt(host) & n.mask) >>> 0) === n.net);

const log = (...a) => console.log(new Date().toISOString(), ...a);

// ── Tunnel ─────────────────────────────────────────────────────────────────────────────────────
let ws = null;
let backoff = 1000;
const channels = new Map(); // channel id -> net.Socket

function send(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
}

function sendData(ch, buf) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const frame = new Uint8Array(4 + buf.length);
  new DataView(frame.buffer).setUint32(0, ch);
  frame.set(buf, 4);
  ws.send(frame);
}

function closeAll(reason) {
  for (const s of channels.values()) s.destroy();
  channels.clear();
  if (reason) log(`closed all connections: ${reason}`);
}

function openChannel({ ch, host, port }) {
  if (!allowed(host)) {
    log(`refused ${host}:${port} (not in ALLOW_NETWORKS)`);
    return send({ t: 'error', ch, msg: `${host} is not in this agent's ALLOW_NETWORKS` });
  }
  const sock = net.connect({ host, port });
  sock.setNoDelay(true);
  channels.set(ch, sock);
  let opened = false;
  const timer = setTimeout(() => {
    if (!opened) sock.destroy(new Error('connection timed out'));
  }, 8000);
  sock.on('connect', () => {
    opened = true;
    clearTimeout(timer);
    send({ t: 'opened', ch });
  });
  sock.on('data', (chunk) => sendData(ch, chunk));
  sock.on('error', (err) => {
    clearTimeout(timer);
    if (channels.get(ch) === sock) send({ t: 'error', ch, msg: `${host}:${port} ${err.code ?? ''} ${err.message}`.trim() });
    channels.delete(ch);
  });
  sock.on('close', () => {
    clearTimeout(timer);
    if (channels.get(ch) === sock) {
      channels.delete(ch);
      send({ t: 'close', ch });
    }
  });
}

function probe({ id, host, port, timeoutMs }) {
  if (!allowed(host)) return send({ t: 'probe-result', id, ok: false, msg: 'not allowed' });
  const started = Date.now();
  const sock = net.connect({ host, port });
  const done = (ok, msg) => {
    sock.destroy();
    send({ t: 'probe-result', id, ok, ms: Date.now() - started, msg });
  };
  sock.setTimeout(Math.min(Math.max(timeoutMs ?? 3000, 500), 15000), () => done(false, 'timeout'));
  sock.once('connect', () => done(true));
  sock.once('error', (err) => done(false, err.code ?? err.message));
}

function onControl(msg) {
  switch (msg.t) {
    case 'welcome':
      backoff = 1000;
      log(`connected to IronWatch as "${msg.name}" (allowed: ${ALLOW.join(', ')})`);
      break;
    case 'open':
      openChannel(msg);
      break;
    case 'close': {
      const s = channels.get(msg.ch);
      channels.delete(msg.ch);
      s?.end();
      setTimeout(() => s?.destroy(), 2000);
      break;
    }
    case 'probe':
      probe(msg);
      break;
    default:
      break;
  }
}

function connect() {
  log(`connecting to ${WS_URL} ...`);
  ws = new WebSocket(WS_URL);
  ws.binaryType = 'arraybuffer';

  ws.addEventListener('open', () => {
    send({ t: 'hello', token: TOKEN, version: VERSION, hostname: os.hostname(), networks: ALLOW });
  });

  ws.addEventListener('message', (ev) => {
    if (typeof ev.data === 'string') {
      try {
        onControl(JSON.parse(ev.data));
      } catch {
        // ignore malformed control messages
      }
      return;
    }
    const buf = Buffer.from(ev.data);
    if (buf.length < 4) return;
    const sock = channels.get(buf.readUInt32BE(0));
    if (sock && !sock.destroyed) sock.write(buf.subarray(4));
  });

  ws.addEventListener('close', (ev) => {
    closeAll();
    if (ev.code === 4401) {
      log(`IronWatch rejected this agent: ${ev.reason || 'bad token'}. Check AGENT_TOKEN; retrying in 60 s.`);
      backoff = 60_000;
    } else {
      log(`disconnected (${ev.code}${ev.reason ? `: ${ev.reason}` : ''}); reconnecting in ${Math.round(backoff / 1000)} s`);
    }
    setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 30_000);
  });

  ws.addEventListener('error', () => {
    // 'close' follows and schedules the reconnect
  });
}

process.on('SIGINT', () => {
  closeAll('stopping');
  process.exit(0);
});
process.on('SIGTERM', () => {
  closeAll('stopping');
  process.exit(0);
});

log(`Webyne IronWatch DC Agent ${VERSION} on ${os.hostname()}`);
connect();
