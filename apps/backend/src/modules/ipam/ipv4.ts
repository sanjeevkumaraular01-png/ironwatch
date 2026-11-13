/** Small IPv4 helpers for IP address management. */

export interface Cidr {
  network: number;
  prefix: number;
  /** Count of all addresses in the block */
  size: number;
  broadcast: number;
}

export function toInt(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip.trim());
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

export const toIp = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');

/** "10.12.14.0/24" → block; the address part is normalised to the network address. */
export function parseCidr(text: string): Cidr | null {
  const [ip, bits] = text.trim().split('/');
  const n = toInt(ip ?? '');
  const prefix = Number(bits);
  if (n === null || !/^\d{1,2}$/.test(bits ?? '') || prefix < 8 || prefix > 32) return null;
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  const network = (n & mask) >>> 0;
  const size = 2 ** (32 - prefix);
  return { network, prefix, size, broadcast: (network + size - 1) >>> 0 };
}

export const cidrText = (c: Cidr) => `${toIp(c.network)}/${c.prefix}`;

export const contains = (c: Cidr, ip: number) => ip >= c.network && ip <= c.broadcast;

/** Addresses that can be given to hosts: all but network and broadcast, except /31 and /32 which use every address. */
export function usableRange(c: Cidr): { first: number; last: number; count: number } {
  if (c.prefix >= 31) return { first: c.network, last: c.broadcast, count: c.size };
  return { first: c.network + 1, last: c.broadcast - 1, count: c.size - 2 };
}

/** The lowest usable address not in `taken` and not inside one of the `excluded` blocks (child subnets). */
export function nextFree(c: Cidr, taken: Set<number>, excluded: Cidr[] = []): number | null {
  const { first, last } = usableRange(c);
  const skip = [...excluded].sort((a, b) => a.network - b.network);
  for (let n = first; n <= last; n++) {
    const inside = skip.find((e) => contains(e, n));
    if (inside) {
      n = inside.broadcast; // the loop's n++ moves past the block
      continue;
    }
    if (!taken.has(n)) return n;
  }
  return null;
}

export function overlaps(a: Cidr, b: Cidr) {
  return a.network <= b.broadcast && b.network <= a.broadcast;
}

/** Is `inner` completely inside `outer` (the same block counts)? */
export const within = (inner: Cidr, outer: Cidr) => outer.network <= inner.network && inner.broadcast <= outer.broadcast;

/** The blocks of the given prefix that make up `c`, in address order; empty when the prefix is not longer. */
export function splitCidr(c: Cidr, prefix: number): Cidr[] {
  if (prefix <= c.prefix || prefix > 32) return [];
  const size = 2 ** (32 - prefix);
  return Array.from({ length: c.size / size }, (_, i) => {
    const network = (c.network + i * size) >>> 0;
    return { network, prefix, size, broadcast: (network + size - 1) >>> 0 };
  });
}
