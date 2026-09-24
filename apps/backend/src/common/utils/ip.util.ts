import { isIP } from 'net';

/** "::ffff:1.2.3.4" (IPv4-mapped IPv6, as Node reports it) becomes "1.2.3.4". */
export function normalizeIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const trimmed = ip.trim().replace(/^::ffff:/i, '');
  return isIP(trimmed) ? trimmed : null;
}

function v4ToInt(ip: string): number {
  return ip.split('.').reduce((n, p) => n * 256 + Number(p), 0) >>> 0;
}

const PRIVATE_V4: Array<[string, number]> = [
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['0.0.0.0', 8],
];

/** Private, loopback or link-local: the address is inside someone's own network, not the internet. */
export function isPrivateIp(ip: string): boolean {
  const n = normalizeIp(ip);
  if (!n) return false;
  if (isIP(n) === 4) {
    const v = v4ToInt(n);
    return PRIVATE_V4.some(([net, bits]) => {
      const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
      return ((v & mask) >>> 0) === ((v4ToInt(net) & mask) >>> 0);
    });
  }
  const lower = n.toLowerCase();
  return lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80');
}

export function isLoopback(ip: string): boolean {
  const n = normalizeIp(ip);
  return !!n && (n === '::1' || n.startsWith('127.'));
}

/** First valid IPv4 address in free text (BMC log messages). */
export function extractIpv4(text: string): string | null {
  const re = /\b(\d{1,3}(?:\.\d{1,3}){3})\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[1].split('.').every((p) => Number(p) <= 255)) return m[1];
  }
  return null;
}
