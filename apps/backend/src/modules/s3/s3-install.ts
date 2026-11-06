/**
 * Installing the engine on a VPS through its DC agent: what IronWatch sends, what the agent reports, and the checks
 * on the chosen directories. The agent never receives a command line, only these values.
 */

/** The one engine release IronWatch installs; the hash was computed from the GitHub release asset on 2026-11-06. */
export const ENGINE_RELEASE = {
  version: '4.50',
  url: 'https://github.com/seaweedfs/seaweedfs/releases/download/4.50/linux_amd64.tar.gz',
  sha256: '8fc88061421a74d1cd486d1cd9dc5874d6495f9ed17fed8fa677bb16bd195b07',
  arch: 'x64',
} as const;

export const ENGINE_PORTS = { s3: 8333, iam: 8111, filer: 8888, master: 9333, volume: 18080 } as const;

export interface Mount {
  path: string;
  device: string;
  fstype: string;
  uuid: string | null;
  rota: boolean | null;
  totalBytes: number;
  freeBytes: number;
  writable: boolean;
}

export interface Preflight {
  agent: { version: string; uid: number | null; hostname: string; arch: string; platform: string; kernel: string; node: string; storageDir: string };
  os: { name: string | null; id: string | null; version: string | null };
  cpus: number;
  memMB: number;
  supervisor: 'systemd' | 'agent';
  clockSynced: boolean | null;
  ports: Record<string, boolean>;
  mounts: Mount[];
  installed: { version: string; dataDirs: Array<{ path: string; diskType: string }>; running: boolean } | null;
}

export interface DataDir {
  path: string;
  /** The engine's disk tag: hdd | ssd | nvme | any short word */
  diskType: string;
}

const DISK_TAG = /^[a-z0-9_-]{1,16}$/;
const MIN_FREE_BYTES = 2 * 1024 * 1024 * 1024;
const MIN_MEM_MB = 1024;

/** Why this machine cannot become a storage node, or null when it can. */
export function preflightProblems(p: Preflight): string[] {
  const out: string[] = [];
  if (p.agent.arch !== ENGINE_RELEASE.arch) out.push(`The engine release is built for x86-64; this machine is ${p.agent.arch}`);
  if (p.agent.platform !== 'linux') out.push(`Only Linux is supported; this machine runs ${p.agent.platform}`);
  if (p.memMB < MIN_MEM_MB) out.push(`At least ${MIN_MEM_MB} MB of memory is needed; this machine has ${p.memMB} MB`);
  const busy = Object.entries(p.ports).filter(([, free]) => !free).map(([port]) => port);
  if (busy.length && !p.installed) out.push(`Port${busy.length === 1 ? '' : 's'} ${busy.join(', ')} already in use on 127.0.0.1`);
  if (!p.mounts.some((m) => m.writable && m.freeBytes >= MIN_FREE_BYTES)) out.push('No writable filesystem with at least 2 GB free');
  if (p.supervisor === 'agent') out.push('No systemd available to the agent (not root, or a container): the engine will run as a child of the agent and restarts with it');
  if (p.clockSynced === false) out.push('The clock is not synchronised (NTP); S3 signatures fail when it drifts more than 15 minutes');
  return out;
}

/** Problems that stop an install (the rest of preflightProblems are warnings). */
export function preflightBlockers(p: Preflight): string[] {
  return preflightProblems(p).filter((m) => /x86-64|Only Linux|memory|already in use|No writable/.test(m));
}

/** The chosen directories must be distinct mounted, writable filesystems with room, with a valid tag. */
export function dataDirProblems(mounts: Mount[], dirs: DataDir[]): string[] {
  const out: string[] = [];
  if (!dirs.length) out.push('Choose at least one directory');
  if (dirs.length > 8) out.push('At most 8 directories');
  const seen = new Set<string>();
  const tags = new Set<string>();
  for (const d of dirs) {
    if (!DISK_TAG.test(d.diskType)) out.push(`"${d.diskType}" is not a disk tag (letters, digits, - and _)`);
    if (tags.has(d.diskType)) out.push(`Tag "${d.diskType}" used twice: every directory needs its own tag, it is what a bucket is pinned to`);
    tags.add(d.diskType);
    if (seen.has(d.path)) out.push(`${d.path} chosen twice`);
    seen.add(d.path);
    const m = mounts.find((x) => x.path === d.path);
    if (!m) out.push(`${d.path} is not a mounted filesystem on that machine`);
    else {
      if (!m.writable) out.push(`${d.path} is not writable by the agent`);
      if (m.freeBytes < MIN_FREE_BYTES) out.push(`${d.path} has less than 2 GB free`);
    }
  }
  return out;
}

/** A sensible tag for a mount: what the disk is, as the engine will call it. */
export const suggestedTag = (m: Mount) => (/nvme/.test(m.device) ? 'nvme' : m.rota === false ? 'ssd' : m.rota === true ? 'hdd' : /nfs|cifs|smb/.test(m.fstype) ? 'nfs' : 'disk');

/** The identity file the engine starts with: IronWatch's admin key only; application keys come through IAM later. */
export function s3ConfigFor(accessKey: string, secretKey: string): string {
  return JSON.stringify({ identities: [{ name: 'ironwatch', credentials: [{ accessKey, secretKey }], actions: ['Admin', 'Read', 'Write', 'List', 'Tagging'] }] });
}
