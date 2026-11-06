#!/usr/bin/env node
/**
 * Webyne IronWatch DC Agent
 *
 * Runs inside a data center (Yotta, CtrlS, NTT, Iron Mountain, ...) on any machine that can reach
 * the BMC network. It dials OUT to IronWatch over one WebSocket (HTTPS port 443), so the DC needs
 * no VPN, no port forwarding and no firewall change. IronWatch asks it to open TCP connections to
 * BMCs (Redfish 443, VNC 5900/5901) and it relays the bytes. It only connects to the networks you
 * allow with ALLOW_NETWORKS. On request it also reports this machine's ARP cache (which IP answers
 * from which MAC, Linux /proc/net/arp) for those networks, so IronWatch's IP address pages show
 * what is in use without a scan.
 *
 * Requirements: Node.js 22 or newer. No other dependencies.
 *
 * Usage:
 *   IRONWATCH_URL=https://ironwatch.example.com \
 *   AGENT_TOKEN=iwa_xxxxx \
 *   ALLOW_NETWORKS=10.12.12.0/24,10.11.12.0/24 \
 *   node ironwatch-agent.mjs
 *
 * Optional:
 *   ALLOW_PORTS=443,5900   TCP ports it may open on BMCs (default 443,5900,5901,5902: Redfish + VNC)
 *   AGENT_INSECURE_TLS=1   only when IronWatch uses a self-signed certificate
 *   STORAGE_NODE=1         this machine may become an S3 Workspace storage node: IronWatch may ask the agent
 *                          to inspect disks, download the pinned SeaweedFS release, write its config and run it
 *                          (systemd when the agent is root on a systemd host, else as a child of the agent).
 *                          Only the fixed "storage" operations below exist; there is no shell.
 *   STORAGE_DIR=/var/lib/ironwatch-storage   where the engine binary, its config and the state file live
 */
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const VERSION = '1.4.0';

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

const PORTS = (flag('ports') ?? process.env.ALLOW_PORTS ?? '443,5900,5901,5902')
  .split(',')
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isInteger(n) && n > 0 && n < 65536);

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
const STORAGE = process.env.STORAGE_NODE === '1';
const STORAGE_DIR = (process.env.STORAGE_DIR || '/var/lib/ironwatch-storage').replace(/\/+$/, '');
/** The engine of a storage node listens on this machine only; IronWatch reaches it through this agent */
const ENGINE_HOST = '127.0.0.1';
const ENGINE_PORTS = [8333, 8111, 8888, 9333, 18080];
const allowedHost = (host) => (net.isIP(host) === 4 && nets.some((n) => ((toInt(host) & n.mask) >>> 0) === n.net)) || (STORAGE && host === ENGINE_HOST);
const allowedPort = (port, host) => PORTS.includes(Number(port)) || (STORAGE && host === ENGINE_HOST && ENGINE_PORTS.includes(Number(port)));

/** Whether one of this machine's network cards is on the host's subnet (otherwise traffic goes to the default gateway). */
function onLocalNetwork(host) {
  if (net.isIP(host) !== 4) return true;
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if ((a.family !== 'IPv4' && a.family !== 4) || a.internal || !a.cidr) continue;
      const bits = Number(a.cidr.split('/')[1]);
      const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
      if (((toInt(host) & mask) >>> 0) === ((toInt(a.address) & mask) >>> 0)) return true;
    }
  }
  return false;
}

const log = (...a) => console.log(new Date().toISOString(), ...a);

// ── Tunnel ─────────────────────────────────────────────────────────────────────────────────────
let ws = null;
let backoff = 1000;
let heartbeatMs = 30_000;
let lastPong = 0;

// Own heartbeat: if IronWatch stops answering (dead link, server restart behind a proxy),
// drop the socket and reconnect instead of waiting for TCP to notice.
setInterval(() => {
  if (!ws || ws.readyState !== WebSocket.OPEN || !lastPong) return;
  if (Date.now() - lastPong > heartbeatMs * 3) {
    reconnect(attempt, `no answer from IronWatch for ${Math.round((Date.now() - lastPong) / 1000)} s`);
    return;
  }
  send({ t: 'ping', ts: Date.now() });
}, 10_000).unref?.();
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

function openChannel({ ch, host, port, udp }) {
  if (!allowedHost(host)) {
    log(`refused ${host}:${port} (not in ALLOW_NETWORKS)`);
    return send({ t: 'error', ch, msg: `${host} is not in this agent's ALLOW_NETWORKS` });
  }
  if (!allowedPort(port, host)) {
    log(`refused ${host}:${port} (port not in ALLOW_PORTS)`);
    return send({ t: 'error', ch, msg: `port ${port} is not in this agent's ALLOW_PORTS (${PORTS.join(',')})` });
  }
  if (udp) return openUdp({ ch, host, port });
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
    // Say plainly when the cause is this machine missing the BMC network card
    const hint = onLocalNetwork(host) ? '' : ` (this agent's machine has no network card on ${host}'s network; check its BMC network adapter)`;
    if (channels.get(ch) === sock) send({ t: 'error', ch, msg: `${host}:${port} ${err.code ?? ''} ${err.message}`.trim() + hint });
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

/** IPMI over LAN (UDP 623): each frame from IronWatch is one datagram to the BMC, each answer one frame back. */
function openUdp({ ch, host, port }) {
  const sock = dgram.createSocket('udp4');
  const wrap = {
    write: (buf) => sock.send(buf, port, host),
    end: () => sock.close(),
    destroy: () => {
      try {
        sock.close();
      } catch {
        // already closed
      }
    },
  };
  channels.set(ch, wrap);
  sock.on('message', (msg) => sendData(ch, msg));
  sock.on('error', (err) => {
    if (channels.get(ch) === wrap) send({ t: 'error', ch, msg: `${host}:${port}/udp ${err.code ?? ''} ${err.message}`.trim() });
    channels.delete(ch);
  });
  sock.on('close', () => {
    if (channels.get(ch) === wrap) {
      channels.delete(ch);
      send({ t: 'close', ch });
    }
  });
  send({ t: 'opened', ch });
}

function probe({ id, host, port, timeoutMs }) {
  if (!allowedHost(host) || !allowedPort(port, host)) return send({ t: 'probe-result', id, ok: false, msg: 'not allowed' });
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

/** This machine's ARP cache for the allowed networks: who answers from which MAC (Linux only). */
function arpTable({ id }) {
  let text;
  try {
    text = fs.readFileSync('/proc/net/arp', 'utf8');
  } catch (err) {
    return send({ t: 'arp-result', id, ok: false, msg: `ARP cache not readable on this host (${err.code ?? err.message}); only Linux is supported` });
  }
  const entries = [];
  for (const line of text.split('\n').slice(1)) {
    const f = line.trim().split(/\s+/);
    if (f.length < 6) continue;
    const [ip, , flags, mac, , dev] = f;
    if (!(parseInt(flags, 16) & 0x2) || /^(00:){5}00$/i.test(mac)) continue; // incomplete entry: no MAC yet
    if (!allowedHost(ip)) continue; // only the networks this agent is for
    entries.push({ ip, mac, dev });
  }
  send({ t: 'arp-result', id, ok: true, entries });
}

// ── S3 Workspace storage node (only with STORAGE_NODE=1) ─────────────────────────────────────
// Fixed operations, each with validated arguments; no command text ever comes from IronWatch.

const run = (file, args, opts = {}) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { timeout: opts.timeout ?? 30_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${file} ${args.join(' ')}: ${(stderr || err.message).toString().trim().slice(0, 300)}`));
      else resolve(stdout.toString());
    });
  });
const exists = (f) => {
  try {
    fs.accessSync(f);
    return true;
  } catch {
    return false;
  }
};
const statePath = () => path.join(STORAGE_DIR, 'state.json');
const readState = () => {
  try {
    return JSON.parse(fs.readFileSync(statePath(), 'utf8'));
  } catch {
    return null;
  }
};
const hasSystemd = () => process.getuid?.() === 0 && exists('/run/systemd/system') && exists('/usr/bin/systemctl');
const UNIT = 'ironwatch-seaweed';

/** Real filesystems this machine has mounted, with free space and whether the disk spins. */
function mounts() {
  const skipFs = new Set(['proc', 'sysfs', 'devtmpfs', 'devpts', 'tmpfs', 'cgroup', 'cgroup2', 'overlay', 'squashfs', 'securityfs', 'pstore', 'bpf', 'debugfs', 'tracefs', 'mqueue', 'hugetlbfs', 'fusectl', 'configfs', 'autofs', 'binfmt_misc', 'rpc_pipefs', 'nsfs', 'ramfs']);
  const out = [];
  let lines = [];
  try {
    lines = fs.readFileSync('/proc/mounts', 'utf8').split('\n');
  } catch {
    return out;
  }
  for (const line of lines) {
    const [device, mountpoint, fstype] = line.split(' ');
    if (!mountpoint || !fstype || skipFs.has(fstype) || mountpoint.startsWith('/proc') || mountpoint.startsWith('/sys') || mountpoint.startsWith('/dev') || mountpoint.startsWith('/run') || mountpoint.startsWith('/boot') || mountpoint.startsWith('/snap')) continue;
    let st;
    try {
      st = fs.statfsSync(mountpoint);
    } catch {
      continue;
    }
    const base = path.basename(device).replace(/\d+$/, (d) => (/nvme|mmcblk/.test(device) ? d : ''));
    let rota = null;
    try {
      const disk = base.replace(/p\d+$/, '');
      rota = fs.readFileSync(`/sys/block/${disk}/queue/rotational`, 'utf8').trim() === '1';
    } catch {
      // not a block device we can see (bind mount, network filesystem)
    }
    let uuid = null;
    try {
      for (const u of fs.readdirSync('/dev/disk/by-uuid')) if (fs.realpathSync(`/dev/disk/by-uuid/${u}`) === fs.realpathSync(device)) uuid = u;
    } catch {
      // no by-uuid directory
    }
    const mp = mountpoint.replace(/\\040/g, ' ');
    out.push({ path: mp, device, fstype, uuid, rota, totalBytes: Number(st.blocks) * Number(st.bsize), freeBytes: Number(st.bavail) * Number(st.bsize), writable: (() => { try { fs.accessSync(mp, fs.constants.W_OK); return true; } catch { return false; } })() });
  }
  return out;
}

const portFree = (port) =>
  new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen(port, ENGINE_HOST, () => srv.close(() => resolve(true)));
  });

async function storagePreflight() {
  const osRelease = (() => {
    try {
      return Object.fromEntries(fs.readFileSync('/etc/os-release', 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '')]));
    } catch {
      return {};
    }
  })();
  let clockSynced = null;
  try {
    clockSynced = /NTPSynchronized=yes/.test(await run('timedatectl', ['show', '-p', 'NTPSynchronized']));
  } catch {
    // no timedatectl (container)
  }
  const ports = {};
  for (const p of ENGINE_PORTS) ports[p] = await portFree(p);
  const state = readState();
  return {
    agent: { version: VERSION, uid: process.getuid?.() ?? null, hostname: os.hostname(), arch: os.arch(), platform: os.platform(), kernel: os.release(), node: process.version, storageDir: STORAGE_DIR },
    os: { name: osRelease.PRETTY_NAME ?? null, id: osRelease.ID ?? null, version: osRelease.VERSION_ID ?? null },
    cpus: os.cpus().length,
    memMB: Math.round(os.totalmem() / 1048576),
    supervisor: hasSystemd() ? 'systemd' : 'agent',
    clockSynced,
    ports,
    mounts: mounts(),
    installed: state ? { version: state.version, dataDirs: state.dataDirs, running: engineRunning() } : null,
  };
}

// The engine process when the agent supervises it itself (no systemd)
let engine = null;
let engineStop = false;
function engineRunning() {
  if (hasSystemd()) return readState()?.started === true; // asked systemctl in status()
  return !!engine && engine.exitCode === null;
}
function serverArgs(state) {
  const dirs = state.dataDirs.map((d) => path.join(d.path, 'ironwatch-seaweed'));
  const ports = { s3: 8333, iam: 8111, filer: 8888, master: 9333, volume: 18080, ...(state.ports ?? {}) };
  return [
    'server', `-ip=${ENGINE_HOST}`, `-ip.bind=${ENGINE_HOST}`, `-dir=${dirs.join(',')}`, `-volume.disk=${state.dataDirs.map((d) => d.diskType).join(',')}`, `-volume.max=${state.dataDirs.map(() => '0').join(',')}`,
    `-master.port=${ports.master}`, `-volume.port=${ports.volume}`, '-filer', `-filer.port=${ports.filer}`, `-filer.disk=${state.dataDirs[0].diskType}`,
    '-s3', `-s3.port=${ports.s3}`, `-s3.config=${path.join(STORAGE_DIR, 's3.json')}`, '-iam', `-iam.port=${ports.iam}`, '-metricsPort=0', `-logdir=${path.join(STORAGE_DIR, 'log')}`,
  ];
}
function startEngineChild(state) {
  if (engine && engine.exitCode === null) return;
  engineStop = false;
  const bin = path.join(STORAGE_DIR, 'bin', `weed-${state.version}`);
  fs.mkdirSync(path.join(STORAGE_DIR, 'log'), { recursive: true });
  const logFile = fs.openSync(path.join(STORAGE_DIR, 'log', 'weed.out'), 'a');
  engine = spawn(bin, serverArgs(state), { stdio: ['ignore', logFile, logFile] });
  log(`storage: engine ${state.version} started (pid ${engine.pid}) on ${state.dataDirs.map((d) => d.path).join(', ')}`);
  engine.on('exit', (code) => {
    log(`storage: engine exited with ${code}`);
    if (!engineStop) setTimeout(() => startEngineChild(readState() ?? state), 5000);
  });
}

function download(url, dest, redirects = 0) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { 'User-Agent': `ironwatch-agent/${VERSION}` } }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects < 5) {
          res.resume();
          return download(res.headers.location, dest, redirects + 1).then(resolve, reject);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`download: HTTP ${res.statusCode}`));
        }
        const out = fs.createWriteStream(dest);
        res.pipe(out);
        out.on('finish', () => out.close(resolve));
        out.on('error', reject);
      })
      .on('error', reject);
  });
}
const sha256File = (f) =>
  new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(f).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });

/**
 * Install or update the engine: validate the chosen directories against the mounts, fetch the pinned release and
 * check its sha256, extract the binary, write the S3 identity file and the state, start it (systemd or as a child).
 * Idempotent: a second call with the same version reuses the binary and only rewrites config.
 */
async function storageInstall(args, progress) {
  const { version, url, sha256, dataDirs, s3Config } = args;
  if (!/^[0-9][0-9.]{1,15}$/.test(String(version))) throw new Error('bad version');
  if (!/^https:\/\/github\.com\/seaweedfs\/seaweedfs\/releases\/download\//.test(String(url))) throw new Error('the release must come from github.com/seaweedfs/seaweedfs');
  if (!/^[0-9a-f]{64}$/.test(String(sha256))) throw new Error('bad sha256');
  if (!Array.isArray(dataDirs) || !dataDirs.length || dataDirs.length > 8) throw new Error('choose 1 to 8 data directories');
  if (typeof s3Config !== 'string' || !s3Config.startsWith('{')) throw new Error('bad s3 config');
  const known = mounts();
  for (const d of dataDirs) {
    if (typeof d.path !== 'string' || !/^[a-z0-9_-]{1,16}$/.test(String(d.diskType))) throw new Error('bad data directory');
    const m = known.find((k) => k.path === d.path);
    if (!m) throw new Error(`${d.path} is not a mounted filesystem on this machine`);
    if (!m.writable) throw new Error(`${d.path} is not writable by the agent`);
  }
  if (os.arch() !== 'x64') throw new Error(`only x86-64 is supported for now (this machine is ${os.arch()})`);

  progress('prepare', `${STORAGE_DIR}: directories`);
  fs.mkdirSync(path.join(STORAGE_DIR, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(STORAGE_DIR, 'tmp'), { recursive: true });
  for (const d of dataDirs) fs.mkdirSync(path.join(d.path, 'ironwatch-seaweed'), { recursive: true });

  const bin = path.join(STORAGE_DIR, 'bin', `weed-${version}`);
  if (!exists(bin)) {
    const tgz = path.join(STORAGE_DIR, 'tmp', `seaweedfs-${version}.tar.gz`);
    progress('download', `SeaweedFS ${version} from GitHub`);
    await download(url, tgz);
    progress('verify', 'sha256 of the download');
    const got = await sha256File(tgz);
    if (got !== sha256) {
      fs.rmSync(tgz, { force: true });
      throw new Error(`sha256 mismatch: expected ${sha256}, got ${got}`);
    }
    progress('extract', 'the weed binary');
    await run('tar', ['-xzf', tgz, '-C', path.join(STORAGE_DIR, 'tmp'), 'weed'], { timeout: 120_000 });
    fs.renameSync(path.join(STORAGE_DIR, 'tmp', 'weed'), bin);
    fs.chmodSync(bin, 0o755);
    fs.rmSync(tgz, { force: true });
  } else progress('download', `SeaweedFS ${version} already here`);
  const ver = await run(bin, ['version']);
  if (!ver.includes(` ${version} `)) throw new Error(`the binary reports "${ver.trim().slice(0, 60)}", not ${version}`);

  progress('configure', 's3 identity and state');
  fs.writeFileSync(path.join(STORAGE_DIR, 's3.json'), s3Config, { mode: 0o600 });
  const state = { version, dataDirs: dataDirs.map((d) => ({ path: d.path, diskType: String(d.diskType) })), ports: {}, installedAt: new Date().toISOString(), supervisor: hasSystemd() ? 'systemd' : 'agent' };
  fs.writeFileSync(statePath(), JSON.stringify(state, null, 2), { mode: 0o600 });

  if (hasSystemd()) {
    progress('service', `systemd unit ${UNIT}`);
    const unit = [
      '[Unit]', 'Description=Webyne IronWatch S3 Workspace engine (SeaweedFS)', 'After=network-online.target', 'Wants=network-online.target', '',
      '[Service]', `ExecStart=${bin} ${serverArgs(state).map((a) => (a.includes(' ') ? JSON.stringify(a) : a)).join(' ')}`, 'Restart=always', 'RestartSec=5', 'LimitNOFILE=65536', `WorkingDirectory=${STORAGE_DIR}`, 'NoNewPrivileges=yes', 'ProtectSystem=full', 'PrivateTmp=yes', '',
      '[Install]', 'WantedBy=multi-user.target', '',
    ].join('\n');
    fs.writeFileSync(`/etc/systemd/system/${UNIT}.service`, unit);
    await run('systemctl', ['daemon-reload']);
    await run('systemctl', ['enable', '--now', `${UNIT}.service`]);
    await run('systemctl', ['restart', `${UNIT}.service`]);
    state.started = true;
    fs.writeFileSync(statePath(), JSON.stringify(state, null, 2), { mode: 0o600 });
  } else {
    progress('service', 'engine as a child of the agent (no systemd here)');
    if (engine && engine.exitCode === null) {
      engineStop = true;
      engine.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 1500));
      engine = null;
    }
    startEngineChild(state);
  }
  progress('wait', 'the S3 port to answer');
  for (let i = 0; i < 60; i++) {
    if (!(await portFree(8333))) return { version, supervisor: state.supervisor, dataDirs: state.dataDirs };
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('the engine did not open port 8333 within 60 s; see the engine log');
}

async function storageStatus() {
  const state = readState();
  if (!state) return { installed: false };
  let running = engineRunning();
  if (hasSystemd()) {
    try {
      running = (await run('systemctl', ['is-active', `${UNIT}.service`])).trim() === 'active';
    } catch {
      running = false;
    }
  }
  return { installed: true, version: state.version, supervisor: state.supervisor, dataDirs: state.dataDirs, running, s3Open: !(await portFree(8333)) };
}

async function storageOp(msg) {
  const { id, op, args } = msg;
  if (!STORAGE) return send({ t: 'storage-result', id, ok: false, msg: 'This agent is not a storage node: start it with STORAGE_NODE=1' });
  const progress = (step, message) => send({ t: 'storage-progress', id, step, message });
  try {
    let data;
    if (op === 'preflight') data = await storagePreflight();
    else if (op === 'install') data = await storageInstall(args ?? {}, progress);
    else if (op === 'status') data = await storageStatus();
    else return send({ t: 'storage-result', id, ok: false, msg: `unknown storage operation "${op}"` });
    send({ t: 'storage-result', id, ok: true, data });
  } catch (err) {
    log(`storage ${op} failed: ${err.message}`);
    send({ t: 'storage-result', id, ok: false, msg: err.message });
  }
}

// An engine installed earlier (agent-supervised) comes back with the agent
if (STORAGE) {
  const st = readState();
  if (st && st.supervisor === 'agent' && exists(path.join(STORAGE_DIR, 'bin', `weed-${st.version}`))) startEngineChild(st);
}

function onControl(msg) {
  switch (msg.t) {
    case 'pong':
      lastPong = Date.now();
      break;
    case 'welcome':
      backoff = 1000;
      lastPong = Date.now();
      heartbeatMs = Math.max(5, Number(msg.heartbeatSec) || 30) * 1000;
      log(`connected to IronWatch as "${msg.name}" (networks: ${ALLOW.join(', ')}; ports: ${PORTS.join(',')})`);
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
    case 'arp':
      arpTable(msg);
      break;
    case 'storage':
      void storageOp(msg);
      break;
    default:
      break;
  }
}

let attempt = 0; // every connection attempt gets a number; events of older attempts are ignored
let welcomed = false;

/** Abandon the current socket, whatever state it is in, and try again after a backoff. */
function reconnect(gen, reason, delay = backoff) {
  if (gen !== attempt) return; // a newer attempt is already running
  attempt++;
  welcomed = false;
  lastPong = 0;
  closeAll();
  const old = ws;
  ws = null;
  try {
    old?.close();
  } catch {
    // ignore
  }
  log(`${reason}; reconnecting in ${Math.round(delay / 1000)} s`);
  setTimeout(connect, delay + Math.floor(Math.random() * 1000)); // jitter: many agents after an outage
  backoff = Math.min(Math.max(backoff, 1000) * 2, 30_000);
}

function connect() {
  const gen = ++attempt;
  welcomed = false;
  log(`connecting to ${WS_URL} ...`);
  const sock = new WebSocket(WS_URL);
  sock.binaryType = 'arraybuffer';
  ws = sock;

  // A failed handshake (e.g. HTTP 502 while IronWatch restarts) does not always raise an
  // event on Node's WebSocket: give up on an attempt that is not welcomed in time.
  const handshake = setTimeout(() => {
    if (gen === attempt && !welcomed) reconnect(gen, 'no answer from IronWatch within 15 s');
  }, 15_000);

  sock.addEventListener('open', () => {
    if (gen !== attempt) return;
    send({ t: 'hello', token: TOKEN, version: VERSION, hostname: os.hostname(), networks: ALLOW, ports: PORTS, storage: STORAGE });
  });

  sock.addEventListener('message', (ev) => {
    if (gen !== attempt) return;
    if (typeof ev.data === 'string') {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return; // ignore malformed control messages
      }
      if (msg.t === 'welcome') {
        welcomed = true;
        clearTimeout(handshake);
      }
      onControl(msg);
      return;
    }
    const buf = Buffer.from(ev.data);
    if (buf.length < 4) return;
    const s = channels.get(buf.readUInt32BE(0));
    if (s && !s.destroyed) s.write(buf.subarray(4));
  });

  sock.addEventListener('close', (ev) => {
    clearTimeout(handshake);
    if (ev.code === 4401) {
      reconnect(gen, `IronWatch rejected this agent: ${ev.reason || 'bad token'}. Check AGENT_TOKEN`, 60_000);
    } else {
      reconnect(gen, `disconnected (${ev.code}${ev.reason ? `: ${ev.reason}` : ''})`);
    }
  });

  sock.addEventListener('error', () => {
    // usually followed by 'close'; the handshake timer covers the cases where it is not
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

log(`Webyne IronWatch DC Agent ${VERSION} on ${os.hostname()}${STORAGE ? ` (storage node, ${STORAGE_DIR})` : ''}`);
connect();
