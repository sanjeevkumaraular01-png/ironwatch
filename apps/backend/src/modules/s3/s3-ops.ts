/**
 * Pure rules for S3 Workspace operations: what to copy in a backup, and which notices a node's state calls for.
 */

export interface ObjectEntry {
  key: string;
  size: number;
  lastModified: Date | null;
}

/**
 * Objects of the source the destination lacks or holds in another size / older version; nothing is ever deleted.
 * With `ignoreTime` (a restore: the backup copy is always "newer" than the original) only key and size count.
 */
export function planCopy(source: ObjectEntry[], dest: ObjectEntry[], ignoreTime = false): { copy: ObjectEntry[]; skipped: number } {
  const have = new Map(dest.map((d) => [d.key, d]));
  const copy: ObjectEntry[] = [];
  let skipped = 0;
  for (const s of source) {
    const d = have.get(s.key);
    const same = d && d.size === s.size && (ignoreTime || !s.lastModified || !d.lastModified || d.lastModified.getTime() >= s.lastModified.getTime() - 1000);
    if (same) skipped++;
    else copy.push(s);
  }
  return { copy, skipped };
}

/** The destination key of a source key under a prefix ("" keeps the key). */
export const withPrefix = (prefix: string, key: string) => `${prefix.replace(/^\/+/, '').replace(/([^/])$/, '$1/').replace(/^\/$/, '')}${key}`;
/** The source key of a destination key under a prefix; null when it is not under it. */
export function withoutPrefix(prefix: string, key: string): string | null {
  const p = prefix ? withPrefix(prefix, '') : '';
  return key.startsWith(p) ? key.slice(p.length) : null;
}

export type Severity = 'INFO' | 'WARNING' | 'CRITICAL';
export interface Notice {
  code: string;
  severity: Severity;
  title: string;
  message: string;
}

export interface NodeFacts {
  name: string;
  state: string;
  lastError: string | null;
  probeState: string | null;
  probeError: string | null;
  targets: Array<{ name: string; diskType: string; capacityBytes: number | null; usedBytes: number | null }>;
}

const DISK_WARN = 85;
const DISK_CRIT = 95;

/**
 * Compares a node's state with what was last announced and returns the notices to send now plus the new
 * announced map. A problem is announced once when it appears and once when it clears; nothing repeats.
 */
export function nodeNotices(node: NodeFacts, announced: Record<string, string>): { notices: Notice[]; announced: Record<string, string> } {
  const next: Record<string, string> = { ...announced };
  const notices: Notice[] = [];
  const set = (code: string, value: string | null, onAppear: () => Notice, onClear: () => Notice) => {
    const before = announced[code] ?? null;
    if (value && value !== before) notices.push(onAppear());
    if (!value && before) notices.push(onClear());
    if (value) next[code] = value;
    else delete next[code];
  };

  set(
    'offline',
    node.state === 'OFFLINE' ? 'offline' : null,
    () => ({ code: 'offline', severity: 'CRITICAL', title: `Storage node ${node.name} is not answering`, message: `IronWatch cannot reach the S3 engine on ${node.name}: ${node.lastError ?? 'no answer'}. Buckets on it are unavailable to every client until it is back.` }),
    () => ({ code: 'offline', severity: 'INFO', title: `Storage node ${node.name} is back`, message: `The S3 engine on ${node.name} answers again.` }),
  );
  set(
    'probe',
    node.state !== 'OFFLINE' && node.probeState === 'FAIL' ? 'fail' : null,
    () => ({ code: 'probe', severity: 'CRITICAL', title: `S3 on ${node.name} refuses the admin key`, message: `The engine answers but the S3 check failed: ${node.probeError ?? 'unknown error'}. Clients are likely failing too.` }),
    () => ({ code: 'probe', severity: 'INFO', title: `S3 on ${node.name} works again`, message: `The S3 check on ${node.name} passes again.` }),
  );
  for (const t of node.targets) {
    const pct = t.capacityBytes && t.usedBytes !== null ? Math.round((t.usedBytes / t.capacityBytes) * 100) : null;
    const level = pct === null ? null : pct >= DISK_CRIT ? 'critical' : pct >= DISK_WARN ? 'warning' : null;
    const code = `disk:${t.diskType}`;
    const before = announced[code] ?? null;
    if (level && level !== before) {
      notices.push({
        code,
        severity: level === 'critical' ? 'CRITICAL' : 'WARNING',
        title: `${t.name} disk on ${node.name} is ${pct}% full`,
        message: level === 'critical' ? `Writes to buckets on this disk will start failing. Free space or add a disk now.` : `Plan more space: buckets pinned to this disk stop accepting writes when it is full.`,
      });
    }
    if (!level && before) notices.push({ code, severity: 'INFO', title: `${t.name} disk on ${node.name} has space again`, message: `${pct}% used.` });
    if (level) next[code] = level;
    else delete next[code];
  }
  return { notices, announced: next };
}

/** A run that has not finished in this long is stuck. */
export const BACKUP_STUCK_MS = 6 * 3_600_000;

/**
 * An object key or folder prefix as IronWatch accepts it: no control characters, no "." / ".." path segments,
 * no backslashes, at most 1024 bytes. Returns the reason it is refused, or null.
 */
export function keyProblem(key: string, { allowEmpty = false } = {}): string | null {
  if (!key) return allowEmpty ? null : 'is empty';
  if (Buffer.byteLength(key, 'utf8') > 1024) return 'is longer than 1024 bytes';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(key)) return 'contains control characters';
  if (key.includes('\\')) return 'contains a backslash';
  if (key.split('/').some((seg) => seg === '.' || seg === '..')) return 'contains a "." or ".." path segment';
  return null;
}

/**
 * Where IronWatch may connect for an S3 engine or a backup destination: http(s) only, no link-local / metadata
 * addresses (169.254.0.0/16 is the cloud metadata range, a classic SSRF target), no loopback: the engine is
 * another container or another machine, never IronWatch's own process.
 */
export function endpointProblem(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return 'is not a URL';
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'must start with http:// or https://';
  if (u.username || u.password) return 'must not carry a user name or password';
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host === '::1' || /^127\./.test(host) || host === '0.0.0.0') return 'must not point at IronWatch itself (loopback)';
  if (/^169\.254\./.test(host) || host === 'metadata.google.internal' || host === 'fd00:ec2::254') return 'must not be a link-local / metadata address';
  return null;
}
