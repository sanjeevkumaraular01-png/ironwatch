/**
 * Who may do what in S3 Workspace. Owners and admins of the organization may do everything; a member or viewer
 * sees only the buckets they were granted, and inside a bucket only what their grants cover:
 *   Read    download objects under the prefix
 *   Write   upload, make folders, delete under the prefix
 *   List    see the folder tree under the prefix (and the path down to it)
 * An access key (an application) is the same idea enforced in the engine's IAM; this file is the portal side.
 */

export interface S3Actor {
  sub: string;
  orgRole?: string | null;
  isSuperAdmin?: boolean;
}

export interface UserGrant {
  bucketId: string;
  /** "" = the whole bucket, else "reports/2026/" */
  prefix: string;
  actions: string[];
  expiresAt?: Date | null;
}

export type S3Action = 'Read' | 'Write' | 'List' | 'Tagging';

/** Organization owners and admins (and super admins) manage nodes, buckets, keys and team grants. */
export const isS3Admin = (a: S3Actor) => !!a.isSuperAdmin || a.orgRole === 'OWNER' || a.orgRole === 'ADMIN';

const live = (g: UserGrant, now = new Date()) => !g.expiresAt || g.expiresAt > now;
const norm = (p: string) => p.replace(/^\/+/, '');

/** May the holder of these grants do `action` on `key` (an object key or a folder prefix) in the bucket? */
export function allowed(grants: UserGrant[], bucketId: string, key: string, action: S3Action, now = new Date()): boolean {
  const k = norm(key);
  return grants.some((g) => g.bucketId === bucketId && live(g, now) && g.actions.includes(action) && k.startsWith(norm(g.prefix)));
}

/**
 * May the folder `prefix` be opened? Yes when a List grant covers it, or when it lies on the way down to a granted
 * prefix (so the person can click through "reports/" to reach "reports/2026/").
 */
export function canOpen(grants: UserGrant[], bucketId: string, prefix: string, now = new Date()): boolean {
  const p = norm(prefix);
  return grants.some((g) => g.bucketId === bucketId && live(g, now) && g.actions.includes('List') && (p.startsWith(norm(g.prefix)) || norm(g.prefix).startsWith(p)));
}

/** Inside an opened folder, which sub-folders may be shown: the ones the person may open. */
export function visibleFolders(grants: UserGrant[], bucketId: string, folders: string[], now = new Date()): string[] {
  return folders.filter((f) => canOpen(grants, bucketId, f, now));
}

/** Inside an opened folder, may the files themselves be listed (a List grant that covers the folder itself)? */
export function canListFiles(grants: UserGrant[], bucketId: string, prefix: string, now = new Date()): boolean {
  return allowed(grants, bucketId, prefix, 'List', now);
}

/** The union of actions a person has anywhere in a bucket, for the buckets list. */
export function bucketActions(grants: UserGrant[], bucketId: string, now = new Date()): S3Action[] {
  const out = new Set<S3Action>();
  for (const g of grants) if (g.bucketId === bucketId && live(g, now)) for (const a of g.actions) out.add(a as S3Action);
  return [...out];
}
