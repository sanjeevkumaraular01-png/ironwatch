'use client';

export interface S3Target {
  id: string;
  name: string;
  diskType: string;
  path: string | null;
  capacityBytes: number | null;
  usedBytes: number | null;
  state: string;
}
export interface S3Node {
  id: string;
  name: string;
  endpoint: string;
  s3Url: string;
  engine: string;
  engineVersion: string | null;
  state: string;
  lastSeenAt: string | null;
  lastError: string | null;
  probeState: string | null;
  probeError: string | null;
  /** Installed through a DC agent: INSTALLING | READY | FAILED (null = registered by hand) */
  installState: string | null;
  installLog: Array<{ at: string; step: string; message: string; level?: string }>;
  dataDirs: Array<{ path: string; diskType: string }>;
  agentId: string | null;
  targets: S3Target[];
  buckets: number;
  keys: number;
}
export interface S3Bucket {
  id: string;
  name: string;
  state: string;
  sizeBytes: number;
  objectCount: number;
  lastError: string | null;
  createdAt: string;
  node: { id: string; name: string; endpoint: string; state: string };
  target: { id: string; name: string; diskType: string } | null;
  grants: number;
  /** What the signed-in person may do in it (everything for owners and admins) */
  myActions: string[];
}
export interface S3Key {
  id: string;
  name: string;
  accessKey: string;
  engineUser: string;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  node: { id: string; name: string; endpoint: string };
  grants: Array<{ id: string; prefix: string; actions: string[]; bucket: { id: string; name: string } }>;
}

export const fmtBytes = (n: number | null | undefined) => {
  if (n === null || n === undefined) return '—';
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${u[i]}`;
};

export const ago = (iso: string | null) => {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

export function StateBadge({ state }: { state: string }) {
  const s = state.toUpperCase();
  const cls =
    s === 'ONLINE' || s === 'ACTIVE' || s === 'HEALTHY'
      ? 'bg-emerald-500/15 text-emerald-400'
      : s === 'OFFLINE' || s === 'ERROR'
        ? 'bg-red-500/15 text-red-400'
        : s === 'CREATING' || s === 'DELETING'
          ? 'bg-sky-500/15 text-sky-300'
          : 'bg-muted text-muted-foreground';
  return <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${cls}`}>{s === 'ACTIVE' || s === 'ONLINE' || s === 'HEALTHY' ? 'Healthy' : s.charAt(0) + s.slice(1).toLowerCase()}</span>;
}
