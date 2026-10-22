import type { Prisma } from '@prisma/client';

/** Things a person can do to a server. */
export type AssetAction = 'view' | 'hardware' | 'power' | 'kvm' | 'manage';
export const ASSET_ACTIONS: AssetAction[] = ['view', 'hardware', 'power', 'kvm', 'manage'];

/** What each role can ever do, whatever its policies say. */
const ROLE_CEILING: Record<string, AssetAction[]> = {
  OWNER: ASSET_ACTIONS,
  ADMIN: ASSET_ACTIONS,
  MEMBER: ['view', 'hardware', 'power', 'kvm'],
  VIEWER: ['view', 'hardware'],
  CUSTOMER: ['view', 'hardware', 'power', 'kvm'],
};

export interface PolicyLike {
  scopeType: string;
  scopeValues: string[];
  actions: string[];
}

export interface AssetFacts {
  id: string;
  customerId?: string | null;
  datacenter?: string | null;
  rack?: string | null;
  tags?: string[] | null;
}

const same = (a: string | null | undefined, b: string) => (a ?? '').trim().toLowerCase() === b.trim().toLowerCase();

export function policyMatches(p: PolicyLike, a: AssetFacts): boolean {
  const v = p.scopeValues ?? [];
  switch (p.scopeType) {
    case 'all':
      return true;
    case 'customer':
      return !!a.customerId && v.includes(a.customerId);
    case 'datacenter':
      return v.some((x) => same(a.datacenter, x));
    case 'rack':
      // "WDC-80/B-14" (datacenter/rack) or just "B-14"
      return v.some((x) => {
        const [dc, rack] = x.includes('/') ? x.split('/') : [null, x];
        return same(a.rack, rack) && (dc === null || same(a.datacenter, dc));
      });
    case 'tag':
      return v.some((x) => (a.tags ?? []).some((t) => same(t, x)));
    case 'assets':
      return v.includes(a.id);
    default:
      return false; // unknown scope never grants anything
  }
}

/** Database filter for the servers a set of policies covers. */
export function policyWhere(p: PolicyLike): Prisma.AssetWhereInput {
  const v = p.scopeValues ?? [];
  switch (p.scopeType) {
    case 'all':
      return {};
    case 'customer':
      return { customerId: { in: v } };
    case 'datacenter':
      return { OR: v.map((x) => ({ datacenter: { equals: x.trim(), mode: 'insensitive' as const } })) };
    case 'rack':
      return {
        OR: v.map((x) => {
          const [dc, rack] = x.includes('/') ? x.split('/') : [null, x];
          return {
            rack: { equals: rack.trim(), mode: 'insensitive' as const },
            ...(dc !== null && { datacenter: { equals: dc.trim(), mode: 'insensitive' as const } }),
          };
        }),
      };
    case 'tag':
      return { tags: { hasSome: v } };
    case 'assets':
      return { id: { in: v } };
    default:
      return { id: { in: [] } };
  }
}

/**
 * The effective access of one person in one organization:
 * - unrestricted: OWNER, ADMIN, super admins, and staff without policies (their role still caps actions)
 * - CUSTOMER: only their customer's servers, only the customer's allowed actions
 * - staff with policies: only servers matching a policy, only that policy's actions
 */
export interface Access {
  unrestricted: boolean;
  role: string;
  /** Prisma filter added to every server query; undefined when unrestricted */
  where?: Prisma.AssetWhereInput;
  can(asset: AssetFacts, action: AssetAction): boolean;
}

export function buildAccess(input: {
  role: string;
  isSuperAdmin: boolean;
  policies: PolicyLike[];
  customer?: { id: string; permissions: string[]; isActive: boolean } | null;
}): Access {
  const { role, isSuperAdmin, policies, customer } = input;
  const ceiling = new Set<string>(isSuperAdmin ? ASSET_ACTIONS : ROLE_CEILING[role] ?? []);

  if (role === 'CUSTOMER' && !isSuperAdmin) {
    const allowed = new Set((customer?.isActive ? customer.permissions : []).filter((a) => ceiling.has(a)));
    const cid = customer?.isActive ? customer.id : null;
    return {
      unrestricted: false,
      role,
      where: cid ? { customerId: cid } : { id: { in: [] } },
      can: (a, action) => !!cid && a.customerId === cid && allowed.has(action),
    };
  }

  if (isSuperAdmin || role === 'OWNER' || role === 'ADMIN' || policies.length === 0) {
    return { unrestricted: true, role, can: (_a, action) => ceiling.has(action) };
  }

  return {
    unrestricted: false,
    role,
    where: { OR: policies.map(policyWhere) },
    can: (a, action) => ceiling.has(action) && policies.some((p) => policyMatches(p, a) && p.actions.includes(action)),
  };
}
