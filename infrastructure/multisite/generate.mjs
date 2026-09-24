#!/usr/bin/env node
/**
 * NexusBMC multi-site VPN generator (WireGuard, hub-and-spoke).
 *
 *   central hub (runs NexusBMC) <── WireGuard ──> one small Linux gateway per data center
 *                                └─ WireGuard ──> admin laptops / phones (remote access)
 *
 * Every data-center gateway dials OUT to the hub, so no inbound firewall change is
 * needed at the DCs. The hub reaches each DC's BMC network through that DC's gateway,
 * and admins on the VPN reach both the NexusBMC UI and the BMC networks.
 *
 * Usage:  node infrastructure/multisite/generate.mjs [sites.json] [outDir]
 * Output: out/hub, out/sites/<CODE>, out/clients/<name>.conf  (contains PRIVATE KEYS)
 * Re-running keeps existing keys (out/keys.json), so adding a site never breaks others.
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const configPath = resolve(process.argv[2] ?? join(here, 'sites.json'));
const outDir = resolve(process.argv[3] ?? join(here, 'out'));

// ── helpers ────────────────────────────────────────────────────────────────
const fail = (msg) => {
  console.error(`\n✗ ${msg}\n`);
  process.exit(1);
};

function ipToInt(ip) {
  const p = String(ip).trim().split('.');
  if (p.length !== 4 || p.some((x) => !/^\d{1,3}$/.test(x) || Number(x) > 255)) return null;
  return p.reduce((n, x) => n * 256 + Number(x), 0) >>> 0;
}
function parseCidr(c) {
  const [ip, pre = '32'] = String(c).trim().split('/');
  const n = ipToInt(ip);
  const prefix = Number(pre);
  if (n === null || !/^\d{1,2}$/.test(pre) || prefix > 32) return null;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return { net: (n & mask) >>> 0, mask, prefix, text: c.trim() };
}
const overlaps = (a, b) => {
  const m = a.prefix < b.prefix ? a.mask : b.mask;
  return ((a.net & m) >>> 0) === ((b.net & m) >>> 0);
};
const inCidr = (ip, c) => ((ipToInt(ip) & c.mask) >>> 0) === c.net;

function wgKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('x25519');
  const priv = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32);
  const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return { privateKey: priv.toString('base64'), publicKey: pub.toString('base64') };
}

function write(file, content, secret = false) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content.replace(/\r\n/g, '\n'), { encoding: 'utf8' });
  try {
    chmodSync(file, secret ? 0o600 : 0o755);
  } catch {
    /* Windows: permissions are applied when copied to Linux */
  }
}

// ── load + validate ────────────────────────────────────────────────────────
if (!existsSync(configPath)) {
  fail(`Config not found: ${configPath}\n  Copy sites.example.json to sites.json and edit it first.`);
}
const cfg = JSON.parse(readFileSync(configPath, 'utf8'));
const tunnel = parseCidr(cfg.tunnelNetwork ?? '');
if (!tunnel) fail('tunnelNetwork must be a CIDR such as 10.250.0.0/24');
if (!cfg.hub?.publicEndpoint || !/^[^\s:]+:\d+$/.test(cfg.hub.publicEndpoint)) {
  fail('hub.publicEndpoint must be "public-ip-or-dns:port", e.g. vpn.example.com:51820');
}
const listenPort = Number(cfg.hub.publicEndpoint.split(':').pop());
const sites = cfg.sites ?? [];
const clients = cfg.clients ?? [];

const usedIps = new Map();
const claimIp = (ip, who) => {
  if (ipToInt(ip) === null || !inCidr(ip, tunnel)) fail(`${who}: tunnelIp ${ip} must be inside ${tunnel.text}`);
  if (usedIps.has(ip)) fail(`${who}: tunnelIp ${ip} is already used by ${usedIps.get(ip)}`);
  usedIps.set(ip, who);
};
claimIp(cfg.hub.tunnelIp, 'hub');

const codes = new Set();
const allNets = [];
for (const s of sites) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$/.test(s.code ?? '')) fail(`Site code "${s.code}" must be 1-20 letters, digits, - or _`);
  const code = s.code.toUpperCase();
  if (codes.has(code)) fail(`Site code ${code} is used twice`);
  codes.add(code);
  claimIp(s.tunnelIp, code);
  if (!Array.isArray(s.subnets) || s.subnets.length === 0) fail(`${code}: add at least one BMC network in "subnets"`);
  for (const raw of s.subnets) {
    const c = parseCidr(raw);
    if (!c) fail(`${code}: "${raw}" is not a CIDR network`);
    if (overlaps(c, tunnel)) fail(`${code}: ${raw} overlaps the VPN tunnel network ${tunnel.text}`);
    const clash = allNets.find((o) => overlaps(o.c, c));
    if (clash) {
      fail(
        `${code}: ${raw} overlaps ${clash.c.text} at ${clash.code}.\n` +
          '  One hub cannot route two sites that use the same addresses.\n' +
          '  Ask the DC team for distinct BMC ranges, or give the sites separate hubs.',
      );
    }
    allNets.push({ code, c });
  }
}
for (const c of clients) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,40}$/.test(c.name ?? '')) fail(`Client name "${c.name}" must be simple letters/digits`);
  claimIp(c.tunnelIp, `client ${c.name}`);
}

// ── keys (kept across runs) ────────────────────────────────────────────────
const keysFile = join(outDir, 'keys.json');
const keys = existsSync(keysFile) ? JSON.parse(readFileSync(keysFile, 'utf8')) : {};
const keyFor = (id) => (keys[id] ??= { ...wgKeyPair(), presharedKey: randomBytes(32).toString('base64') });
const hubKey = keyFor('hub');
const hubMask = `/${tunnel.prefix}`;

// ── hub ────────────────────────────────────────────────────────────────────
let hubConf = `# NexusBMC VPN hub. Generated by infrastructure/multisite/generate.mjs. Contains a PRIVATE KEY.
[Interface]
Address = ${cfg.hub.tunnelIp}${hubMask}
ListenPort = ${listenPort}
PrivateKey = ${hubKey.privateKey}
# Let admins on the VPN reach the data centers through the hub
PostUp = sysctl -w net.ipv4.ip_forward=1; iptables -A FORWARD -i %i -o %i -j ACCEPT
PostDown = iptables -D FORWARD -i %i -o %i -j ACCEPT
`;
for (const s of sites) {
  const code = s.code.toUpperCase();
  const k = keyFor(`site:${code}`);
  hubConf += `
# ${code} · ${s.name ?? ''}
[Peer]
PublicKey = ${k.publicKey}
PresharedKey = ${k.presharedKey}
AllowedIPs = ${[`${s.tunnelIp}/32`, ...s.subnets].join(', ')}
`;
}
for (const c of clients) {
  const k = keyFor(`client:${c.name}`);
  hubConf += `
# admin device: ${c.name}
[Peer]
PublicKey = ${k.publicKey}
PresharedKey = ${k.presharedKey}
AllowedIPs = ${c.tunnelIp}/32
`;
}
write(join(outDir, 'hub', 'wg0.conf'), hubConf, true);
write(
  join(outDir, 'hub', 'install.sh'),
  `#!/bin/sh
# Run as root on the central server (Ubuntu/Debian) next to wg0.conf.
set -e
apt-get update -qq && apt-get install -y -qq wireguard iptables
install -m 600 "$(dirname "$0")/wg0.conf" /etc/wireguard/wg0.conf
echo 'net.ipv4.ip_forward=1' > /etc/sysctl.d/99-nexusbmc-vpn.conf && sysctl -p /etc/sysctl.d/99-nexusbmc-vpn.conf
systemctl enable --now wg-quick@wg0
if command -v ufw >/dev/null 2>&1; then ufw allow ${listenPort}/udp || true; fi
echo "Hub is up. Open UDP ${listenPort} on this server's firewall / cloud security group."
wg show wg0
`,
);

// ── one gateway per data center ────────────────────────────────────────────
for (const s of sites) {
  const code = s.code.toUpperCase();
  const k = keyFor(`site:${code}`);
  const lan = s.lanInterface || 'eth0';
  const conf = `# NexusBMC site gateway ${code} · ${s.name ?? ''}. Contains a PRIVATE KEY.
# The gateway dials out to the hub; nothing needs to be opened inbound at the DC.
[Interface]
Address = ${s.tunnelIp}/32
PrivateKey = ${k.privateKey}
# Traffic from the VPN leaves into the BMC network with this box's LAN address,
# so BMCs answer without any route change on the DC router.
PostUp = sysctl -w net.ipv4.ip_forward=1; iptables -t nat -A POSTROUTING -s ${tunnel.text} -o ${lan} -j MASQUERADE; iptables -A FORWARD -i %i -o ${lan} -j ACCEPT; iptables -A FORWARD -i ${lan} -o %i -m state --state RELATED,ESTABLISHED -j ACCEPT
PostDown = iptables -t nat -D POSTROUTING -s ${tunnel.text} -o ${lan} -j MASQUERADE; iptables -D FORWARD -i %i -o ${lan} -j ACCEPT; iptables -D FORWARD -i ${lan} -o %i -m state --state RELATED,ESTABLISHED -j ACCEPT

[Peer]
# hub
PublicKey = ${hubKey.publicKey}
PresharedKey = ${k.presharedKey}
Endpoint = ${cfg.hub.publicEndpoint}
AllowedIPs = ${tunnel.text}
PersistentKeepalive = 25
`;
  write(join(outDir, 'sites', code, 'wg0.conf'), conf, true);
  write(
    join(outDir, 'sites', code, 'install.sh'),
    `#!/bin/sh
# Run as root on the ${code} gateway (any small Ubuntu/Debian VM or box on the BMC network).
# "${lan}" must be the interface that faces ${s.subnets.join(', ')}. Edit wg0.conf if it differs.
set -e
apt-get update -qq && apt-get install -y -qq wireguard iptables
install -m 600 "$(dirname "$0")/wg0.conf" /etc/wireguard/wg0.conf
echo 'net.ipv4.ip_forward=1' > /etc/sysctl.d/99-nexusbmc-vpn.conf && sysctl -p /etc/sysctl.d/99-nexusbmc-vpn.conf
systemctl enable --now wg-quick@wg0
sleep 3
ping -c 2 -W 2 ${cfg.hub.tunnelIp} && echo "${code} is connected to the hub." || echo "Hub not answering yet: check that UDP ${listenPort} is open on the hub."
`,
  );
}

// ── admin devices (laptop / phone) ─────────────────────────────────────────
for (const c of clients) {
  const k = keyFor(`client:${c.name}`);
  const routes = [tunnel.text, ...sites.flatMap((s) => s.subnets)];
  write(
    join(outDir, 'clients', `${c.name}.conf`),
    `# NexusBMC admin VPN for ${c.name}. Import into the WireGuard app. Contains a PRIVATE KEY.
# Only NexusBMC and data-center BMC traffic goes through the VPN; normal internet does not.
[Interface]
Address = ${c.tunnelIp}/32
PrivateKey = ${k.privateKey}

[Peer]
PublicKey = ${hubKey.publicKey}
PresharedKey = ${k.presharedKey}
Endpoint = ${cfg.hub.publicEndpoint}
AllowedIPs = ${routes.join(', ')}
PersistentKeepalive = 25
`,
    true,
  );
}

write(keysFile, JSON.stringify(keys, null, 2), true);

// ── summary ────────────────────────────────────────────────────────────────
const pad = (s, n) => String(s).padEnd(n);
console.log(`\n✓ Generated VPN configs in ${outDir}\n`);
console.log(`  Hub         ${cfg.hub.tunnelIp}  (listens on UDP ${listenPort}, endpoint ${cfg.hub.publicEndpoint})`);
console.log('\n  Enter these in NexusBMC → Sites:\n');
console.log(`  ${pad('CODE', 8)}${pad('NAME', 20)}${pad('GATEWAY TUNNEL IP', 20)}BMC NETWORKS`);
for (const s of sites) {
  console.log(`  ${pad(s.code.toUpperCase(), 8)}${pad(s.name ?? '', 20)}${pad(s.tunnelIp, 20)}${s.subnets.join(', ')}`);
}
if (clients.length) {
  console.log(`\n  Admin devices: ${clients.map((c) => `${c.name} (${c.tunnelIp})`).join(', ')}`);
  console.log(`  On the VPN, open NexusBMC at https://${cfg.hub.tunnelIp}/`);
}
console.log('\n  Next: copy out/hub to the hub and out/sites/<CODE> to each gateway, then run install.sh as root.');
console.log('  Keep out/ private: it holds every private key.\n');
