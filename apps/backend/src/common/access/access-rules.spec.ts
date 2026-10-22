import { ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { buildAccess, policyMatches, policyWhere } from './access-rules';
import { RolesGuard } from '../guards/roles.guard';
import { PORTAL_ROUTE_KEY } from '../decorators/portal-route.decorator';

const dell = { id: 'a1', customerId: 'c1', datacenter: 'WDC-80', rack: 'R2R1', tags: ['Production'] };
const hpe = { id: 'a2', customerId: 'c2', datacenter: 'WDC-80', rack: 'B-14', tags: ['GPU'] };
const other = { id: 'a3', customerId: null, datacenter: 'Yotta', rack: 'A1', tags: [] };

describe('access rules', () => {
  it('owners, admins and super admins see and do everything', () => {
    for (const role of ['OWNER', 'ADMIN']) {
      const a = buildAccess({ role, isSuperAdmin: false, policies: [] });
      expect(a.unrestricted).toBe(true);
      expect(a.can(other, 'manage')).toBe(true);
    }
    expect(buildAccess({ role: 'VIEWER', isSuperAdmin: true, policies: [] }).can(other, 'power')).toBe(true);
  });

  it('caps staff by role even without policies: viewers cannot power or open consoles, members cannot manage', () => {
    const viewer = buildAccess({ role: 'VIEWER', isSuperAdmin: false, policies: [] });
    expect(viewer.can(dell, 'view')).toBe(true);
    expect(viewer.can(dell, 'power')).toBe(false);
    expect(viewer.can(dell, 'kvm')).toBe(false);
    const member = buildAccess({ role: 'MEMBER', isSuperAdmin: false, policies: [] });
    expect(member.can(dell, 'power')).toBe(true);
    expect(member.can(dell, 'manage')).toBe(false);
  });

  it('keeps a customer to their own servers and their allowed actions', () => {
    const a = buildAccess({ role: 'CUSTOMER', isSuperAdmin: false, policies: [], customer: { id: 'c1', permissions: ['view', 'power'], isActive: true } });
    expect(a.unrestricted).toBe(false);
    expect(a.where).toEqual({ customerId: 'c1' });
    expect(a.can(dell, 'power')).toBe(true);
    expect(a.can(dell, 'kvm')).toBe(false); // not granted
    expect(a.can(dell, 'manage')).toBe(false); // never for customers
    expect(a.can(hpe, 'view')).toBe(false); // another customer's server
    expect(a.can(other, 'view')).toBe(false); // nobody's server
  });

  it('gives a customer nothing when the customer is switched off or missing', () => {
    const off = buildAccess({ role: 'CUSTOMER', isSuperAdmin: false, policies: [], customer: { id: 'c1', permissions: ['view'], isActive: false } });
    expect(off.can(dell, 'view')).toBe(false);
    expect(off.where).toEqual({ id: { in: [] } });
    const none = buildAccess({ role: 'CUSTOMER', isSuperAdmin: false, policies: [], customer: null });
    expect(none.can(dell, 'view')).toBe(false);
  });

  it('limits staff with policies to the matching servers and actions', () => {
    const a = buildAccess({
      role: 'MEMBER',
      isSuperAdmin: false,
      policies: [
        { scopeType: 'rack', scopeValues: ['WDC-80/B-14'], actions: ['view', 'power'] },
        { scopeType: 'tag', scopeValues: ['production'], actions: ['view'] },
      ],
    });
    expect(a.can(hpe, 'power')).toBe(true);
    expect(a.can(dell, 'view')).toBe(true); // via the tag
    expect(a.can(dell, 'power')).toBe(false); // tag policy only allows view
    expect(a.can(other, 'view')).toBe(false);
    // A policy cannot lift the role ceiling
    const v = buildAccess({ role: 'VIEWER', isSuperAdmin: false, policies: [{ scopeType: 'all', scopeValues: [], actions: ['power', 'manage'] }] });
    expect(v.can(dell, 'power')).toBe(false);
  });

  it('matches every scope type and refuses unknown ones', () => {
    expect(policyMatches({ scopeType: 'datacenter', scopeValues: ['wdc-80'], actions: [] }, dell)).toBe(true);
    expect(policyMatches({ scopeType: 'rack', scopeValues: ['R2R1'], actions: [] }, dell)).toBe(true);
    expect(policyMatches({ scopeType: 'rack', scopeValues: ['Yotta/R2R1'], actions: [] }, dell)).toBe(false);
    expect(policyMatches({ scopeType: 'assets', scopeValues: ['a3'], actions: [] }, other)).toBe(true);
    expect(policyMatches({ scopeType: 'customer', scopeValues: ['c2'], actions: [] }, dell)).toBe(false);
    expect(policyMatches({ scopeType: 'everything', scopeValues: [], actions: [] }, dell)).toBe(false);
    expect(policyWhere({ scopeType: 'everything', scopeValues: [], actions: [] })).toEqual({ id: { in: [] } });
  });
});

describe('customer portal lock', () => {
  const guard = (meta: Record<string, unknown>) =>
    new RolesGuard({ getAllAndOverride: (key: string) => meta[key] } as unknown as Reflector);
  const ctx = (user: unknown) =>
    ({ getHandler: () => null, getClass: () => null, switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as never;

  it('refuses customers on every route not marked for the portal, even routes without a role', () => {
    expect(() => guard({}).canActivate(ctx({ orgRole: 'CUSTOMER', isSuperAdmin: false }))).toThrow(ForbiddenException);
  });

  it('lets customers use portal routes and staff use normal ones', () => {
    expect(guard({ [PORTAL_ROUTE_KEY]: true }).canActivate(ctx({ orgRole: 'CUSTOMER', isSuperAdmin: false }))).toBe(true);
    expect(guard({}).canActivate(ctx({ orgRole: 'VIEWER', isSuperAdmin: false }))).toBe(true);
  });

  it('never lets a customer meet a staff role requirement', () => {
    expect(() => guard({ roles: ['VIEWER'], [PORTAL_ROUTE_KEY]: true }).canActivate(ctx({ orgRole: 'CUSTOMER', isSuperAdmin: false }))).toThrow(ForbiddenException);
  });
});
