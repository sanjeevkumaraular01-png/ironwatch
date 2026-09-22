export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function retry<T>(
  fn: () => Promise<T>,
  retries: number,
  delayMs = 1000,
): Promise<T> {
  return fn().catch((err) => {
    if (retries <= 0) throw err;
    return sleep(delayMs).then(() => retry(fn, retries - 1, delayMs * 2));
  });
}

export function chunk<T>(array: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < array.length; i += size) {
    chunks.push(array.slice(i, i + size));
  }
  return chunks;
}

export function cidrToIpRange(cidr: string): { start: string; end: string; count: number } {
  const [ip, prefixLenStr] = cidr.split('/');
  const prefixLen = parseInt(prefixLenStr, 10);
  const ipParts = ip.split('.').map(Number);
  const ipInt = (ipParts[0] << 24) | (ipParts[1] << 16) | (ipParts[2] << 8) | ipParts[3];
  const mask = ~((1 << (32 - prefixLen)) - 1);
  const networkInt = ipInt & mask;
  const broadcastInt = networkInt | ~mask;
  const count = broadcastInt - networkInt - 1;

  const intToIp = (n: number) => [
    (n >>> 24) & 255,
    (n >>> 16) & 255,
    (n >>> 8) & 255,
    n & 255,
  ].join('.');

  return {
    start: intToIp(networkInt + 1),
    end: intToIp(broadcastInt - 1),
    count: Math.max(0, count),
  };
}

export function generateHostsFromCidr(cidr: string): string[] {
  const { start, end, count } = cidrToIpRange(cidr);
  if (count > 65536) {
    throw new Error('CIDR range too large (max /16)');
  }

  const startParts = start.split('.').map(Number);
  const hosts: string[] = [];
  const current = [...startParts];

  for (let i = 0; i < count; i++) {
    hosts.push(current.join('.'));
    // Increment IP
    for (let j = 3; j >= 0; j--) {
      current[j]++;
      if (current[j] <= 255) break;
      current[j] = 0;
    }
    if (current.join('.') === end) break;
  }

  return hosts;
}

export function parseIpmiSensorOutput(output: string): Array<{
  name: string;
  value: string;
  unit: string;
  status: string;
}> {
  return output
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const parts = line.split('|').map((p) => p.trim());
      if (parts.length < 4) return null;
      return {
        name: parts[0],
        value: parts[1],
        unit: parts[2],
        status: parts[3],
      };
    })
    .filter(Boolean) as Array<{ name: string; value: string; unit: string; status: string }>;
}

export function parseIpmiSelOutput(output: string): Array<{
  id: string;
  timestamp: string;
  event: string;
  severity: string;
}> {
  return output
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const parts = line.split('|').map((p) => p.trim());
      if (parts.length < 4) return null;
      const [id, timestamp, ...eventParts] = parts;
      const event = eventParts.slice(0, -1).join(' | ');
      const status = eventParts[eventParts.length - 1] || 'Unknown';
      return { id, timestamp, event, severity: status };
    })
    .filter(Boolean) as Array<{ id: string; timestamp: string; event: string; severity: string }>;
}
