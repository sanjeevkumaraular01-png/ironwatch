/**
 * Small IPv4 CIDR helpers used to map a BMC address to its site and to warn
 * when two sites claim overlapping management networks (which breaks VPN routing).
 */

export interface Ipv4Cidr {
  network: number; // unsigned 32-bit network address
  prefix: number;
  text: string; // normalised "a.b.c.d/p"
}

export function ipv4ToInt(ip: string): number | null {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n >>> 0;
}

function intToIpv4(n: number): string {
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

function maskFor(prefix: number): number {
  return prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
}

/** Parses "10.12.12.0/24" (a bare IP counts as /32). Host bits are cleared. */
export function parseCidr(input: string): Ipv4Cidr | null {
  const [ipPart, prefixPart] = input.trim().split('/');
  const ip = ipv4ToInt(ipPart ?? '');
  if (ip === null) return null;
  const prefix = prefixPart === undefined ? 32 : Number(prefixPart);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32 || (prefixPart !== undefined && !/^\d{1,2}$/.test(prefixPart))) {
    return null;
  }
  const network = (ip & maskFor(prefix)) >>> 0;
  return { network, prefix, text: `${intToIpv4(network)}/${prefix}` };
}

export function cidrContains(cidr: Ipv4Cidr, ip: string): boolean {
  const n = ipv4ToInt(ip);
  if (n === null) return false;
  return ((n & maskFor(cidr.prefix)) >>> 0) === cidr.network;
}

export function cidrsOverlap(a: Ipv4Cidr, b: Ipv4Cidr): boolean {
  const prefix = Math.min(a.prefix, b.prefix);
  const mask = maskFor(prefix);
  return ((a.network & mask) >>> 0) === ((b.network & mask) >>> 0);
}
