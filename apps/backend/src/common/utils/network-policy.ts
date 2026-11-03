import { BadRequestException } from '@nestjs/common';
import { promises as dns } from 'dns';
import { isIP } from 'net';

/**
 * Private BMC networks are reached only through a DC agent (outbound WSS from the data center).
 * With PRIVATE_BMC_REQUIRES_AGENT=true (the production default) IronWatch never opens a direct
 * connection from the VPS to a private, loopback or link-local address, so there is no
 * "Internet -> VPS -> 10.x BMC" path. Set it to false only when IronWatch itself runs inside the
 * management network or a separately secured VPN routes those addresses.
 */
export function privateBmcRequiresAgent(): boolean {
  const v = process.env.PRIVATE_BMC_REQUIRES_AGENT;
  if (v === undefined || v === '') return process.env.NODE_ENV === 'production';
  return v === 'true' || v === '1';
}

const toInt = (ip: string) => ip.split('.').reduce((n, p) => n * 256 + Number(p), 0) >>> 0;
const inV4 = (ip: string, base: string, bits: number) => {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return ((toInt(ip) & mask) >>> 0) === ((toInt(base) & mask) >>> 0);
};

/** RFC 1918, CGNAT, loopback, link-local and their IPv6 equivalents. */
export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    return (
      inV4(ip, '10.0.0.0', 8) ||
      inV4(ip, '172.16.0.0', 12) ||
      inV4(ip, '192.168.0.0', 16) ||
      inV4(ip, '100.64.0.0', 10) ||
      inV4(ip, '127.0.0.0', 8) ||
      inV4(ip, '169.254.0.0', 16)
    );
  }
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s.startsWith('::ffff:')) return isPrivateAddress(s.slice(7));
    return s === '::1' || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe80');
  }
  return false;
}

/**
 * Throws when a direct (non-agent) connection to `host` is not allowed by policy.
 * Host names are resolved, so a name pointing at a private address is refused too.
 */
export async function assertDirectBmcAllowed(host: string): Promise<void> {
  if (!privateBmcRequiresAgent()) return;
  let addresses: string[] = [];
  if (isIP(host)) {
    addresses = [host];
  } else {
    try {
      addresses = (await dns.lookup(host, { all: true })).map((a) => a.address);
    } catch {
      return; // unresolvable: the connection itself will fail with a clear error
    }
  }
  if (addresses.some(isPrivateAddress)) {
    throw new BadRequestException(
      `${host} is a private address. IronWatch reaches private BMC networks only through a DC agent: ` +
        'add an agent for that data center (DC Agents) and choose it under "Reached via" on this server.',
    );
  }
}

// ── Picking the DC agent for an address ──────────────────────────────────────

/** True when the IPv4 address lies in the CIDR network ("10.12.14.0/24"). */
export function inCidr(ip: string, cidr: string): boolean {
  const [base, bitsRaw = '32'] = cidr.split('/');
  const bits = Number(bitsRaw);
  if (isIP(ip) !== 4 || isIP(base) !== 4 || !(bits >= 0 && bits <= 32)) return false;
  return inV4(ip, base, bits);
}

/** The agent whose allowed networks contain the address, most specific network first. */
export function agentForAddress<A extends { allowedNetworks: string[] }>(agents: A[], ip: string | undefined): A | undefined {
  if (!ip) return undefined;
  let best: { agent: A; bits: number } | undefined;
  for (const a of agents) {
    for (const n of a.allowedNetworks) {
      const bits = Number(n.split('/')[1] ?? 32);
      if (inCidr(ip, n) && (!best || bits > best.bits)) best = { agent: a, bits };
    }
  }
  return best?.agent;
}
