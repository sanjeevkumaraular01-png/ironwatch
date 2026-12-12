import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtStrategy } from './jwt.strategy';

const payload = { sub: 'u1', email: 'a@b.c', username: 'a', isSuperAdmin: false, orgId: 'orgA', orgRole: 'MEMBER' as const };
const req = (org?: string) => ({ method: 'GET', headers: org ? { 'x-organization-id': org } : {} }) as never;

describe('JwtStrategy.validate', () => {
  const user = { findUnique: jest.fn() };
  const organizationMember = { findFirst: jest.fn() };
  const organization = { findUnique: jest.fn().mockResolvedValue({ settings: {} }) };
  const strategy = new JwtStrategy({ get: () => 'secret-for-tests-0123456789abcdef' } as never, { user, organizationMember, organization } as never);

  beforeEach(() => {
    user.findUnique.mockResolvedValue({ id: 'u1', email: 'a@b.c', username: 'a', isActive: true, isSuperAdmin: false });
    organizationMember.findFirst.mockReset();
  });

it('makes an owner without 2-step sign-in set it up when the organization requires it', async () => {
    organizationMember.findFirst.mockResolvedValue({ role: 'OWNER' });
    organization.findUnique.mockResolvedValueOnce({ settings: { security: { requireAdminMfa: true } } });
    expect((await strategy.validate(req(), payload)).mfaSetupRequired).toBe(true);
    organization.findUnique.mockResolvedValueOnce({ settings: {} });
    expect((await strategy.validate(req(), payload)).mfaSetupRequired).toBe(false);
  });

  it('does not ask members, or owners who already use 2-step sign-in', async () => {
    organization.findUnique.mockResolvedValue({ settings: { security: { requireAdminMfa: true } } });
    organizationMember.findFirst.mockResolvedValue({ role: 'MEMBER' });
    expect((await strategy.validate(req(), payload)).mfaSetupRequired).toBe(false);
    user.findUnique.mockResolvedValueOnce({ id: 'u1', email: 'a@b.c', username: 'a', isActive: true, isSuperAdmin: false, mfaEnabled: true });
    organizationMember.findFirst.mockResolvedValue({ role: 'OWNER' });
    expect((await strategy.validate(req(), payload)).mfaSetupRequired).toBe(false);
    organization.findUnique.mockResolvedValue({ settings: {} });
  });

  it('uses the organization from the token and the role from the current membership', async () => {
    organizationMember.findFirst.mockResolvedValue({ role: 'MEMBER' });
    const r = await strategy.validate(req(), payload);
    expect(r).toMatchObject({ orgId: 'orgA', orgRole: 'MEMBER' });
    expect(organizationMember.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ organizationId: 'orgA', isActive: true }) }));
  });

  it('applies a lowered role at once, whatever the token says', async () => {
    organizationMember.findFirst.mockResolvedValue({ role: 'VIEWER' });
    const r = await strategy.validate(req(), { ...payload, orgRole: 'OWNER' as never });
    expect(r.orgRole).toBe('VIEWER');
  });

  it('rejects a token of someone removed from the organization', async () => {
    organizationMember.findFirst.mockResolvedValue(null);
    await expect(strategy.validate(req(), payload)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects an X-Organization-Id the user is not a member of', async () => {
    organizationMember.findFirst.mockResolvedValue(null);
    await expect(strategy.validate(req('orgB'), payload)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('switches to another organization with the role from that membership', async () => {
    organizationMember.findFirst.mockResolvedValue({ role: 'VIEWER' });
    const r = await strategy.validate(req('orgB'), { ...payload, orgRole: 'OWNER' as never });
    expect(r).toMatchObject({ orgId: 'orgB', orgRole: 'VIEWER' });
  });

  it('lets super admins into any organization', async () => {
    user.findUnique.mockResolvedValue({ id: 'u1', email: 'a@b.c', username: 'a', isActive: true, isSuperAdmin: true });
    organizationMember.findFirst.mockResolvedValue(null);
    const r = await strategy.validate(req('orgZ'), payload);
    expect(r.orgId).toBe('orgZ');
  });

  it('a token without an organization works in the first organization the person belongs to (IW-AUD-002)', async () => {
    organizationMember.findFirst.mockResolvedValue({ organizationId: 'orgFirst', role: 'VIEWER' });
    const r = await strategy.validate(req(), { ...payload, orgId: undefined, orgRole: undefined });
    expect(r).toMatchObject({ orgId: 'orgFirst', orgRole: 'VIEWER' });
    expect(organizationMember.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'u1', isActive: true }, orderBy: { joinedAt: 'asc' } }));
  });

  it('refuses a token without an organization of someone no organization has (it would see every tenant)', async () => {
    organizationMember.findFirst.mockResolvedValue(null);
    await expect(strategy.validate(req(), { ...payload, orgId: undefined, orgRole: undefined })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets a super admin work without an organization', async () => {
    user.findUnique.mockResolvedValue({ id: 'u1', email: 'a@b.c', username: 'a', isActive: true, isSuperAdmin: true });
    const r = await strategy.validate(req(), { ...payload, orgId: undefined, orgRole: undefined });
    expect(r.orgId).toBeUndefined();
    expect(organizationMember.findFirst).not.toHaveBeenCalled();
  });

  it('rejects inactive users', async () => {
    user.findUnique.mockResolvedValue({ id: 'u1', isActive: false });
    await expect(strategy.validate(req(), payload)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('JwtStrategy session check', () => {
  const user = { findUnique: jest.fn().mockResolvedValue({ id: 'u1', email: 'a@b.c', username: 'a', isActive: true, isSuperAdmin: false }) };
  const session = { findUnique: jest.fn() };
  const strategy = new JwtStrategy({ get: () => 'secret-for-tests-0123456789abcdef' } as never, { user, session, organizationMember: { findFirst: jest.fn().mockResolvedValue({ role: 'MEMBER' }) } } as never);
  const withSession = { ...payload, sessionId: 's1' };

  it('accepts a token whose session is active', async () => {
    session.findUnique.mockResolvedValue({ isActive: true, expiresAt: new Date(Date.now() + 60_000) });
    await expect(strategy.validate(req(), withSession)).resolves.toMatchObject({ sessionId: 's1' });
  });

  it('rejects a token whose session was logged out', async () => {
    session.findUnique.mockResolvedValue({ isActive: false, expiresAt: new Date(Date.now() + 60_000) });
    await expect(strategy.validate(req(), withSession)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('JwtStrategy CSRF rule for the session cookie (IW-AUD-017)', () => {
  const user = { findUnique: jest.fn().mockResolvedValue({ id: 'u1', email: 'a@b.c', username: 'a', isActive: true, isSuperAdmin: false }) };
  const organizationMember = { findFirst: jest.fn().mockResolvedValue({ role: 'MEMBER' }) };
  const organization = { findUnique: jest.fn().mockResolvedValue({ settings: {} }) };
  const strategy = new JwtStrategy({ get: () => 'secret-for-tests-0123456789abcdef' } as never, { user, organizationMember, organization } as never);
  const call = (method: string, headers: Record<string, string>) => strategy.validate({ method, headers } as never, payload);

  it('refuses a change signed in by the cookie alone, without the app header', async () => {
    await expect(call('POST', {})).rejects.toBeInstanceOf(ForbiddenException);
    await expect(call('DELETE', { 'x-requested-with': 'XMLHttpRequest' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('accepts the change from the IronWatch app, and reads without the header', async () => {
    await expect(call('POST', { 'x-requested-with': 'IronWatch' })).resolves.toMatchObject({ sub: 'u1' });
    await expect(call('GET', {})).resolves.toMatchObject({ sub: 'u1' });
  });

  it('leaves Bearer clients (the phone app, scripts) alone: a forged page cannot send a Bearer token', async () => {
    await expect(call('PATCH', { authorization: 'Bearer abc.def.ghi' })).resolves.toMatchObject({ sub: 'u1' });
  });
});
