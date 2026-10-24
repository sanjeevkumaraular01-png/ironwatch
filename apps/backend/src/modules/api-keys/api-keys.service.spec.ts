import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { buildAccess, buildKeyAccess } from '../../common/access/access-rules';
import { ApiKeysService, ipAllowed, sha256, validAllowEntry } from './api-keys.service';

const RAW = 'iwk_ABCDEFGHJKLM_' + 'a'.repeat(40);

function service(row: Record<string, unknown> | null, role = 'ADMIN') {
  const updates: unknown[] = [];
  const audits: Array<{ action: string; status?: string }> = [];
  const prisma = {
    apiKey: {
      findUnique: async () => row,
      update: async (q: unknown) => (updates.push(q), q),
      create: async (q: { data: Record<string, unknown> }) => ({ id: 'k1', ...q.data }),
    },
    organizationMember: { findFirst: async () => (role ? { role } : null) },
    user: { findUnique: async () => ({ isSuperAdmin: false, isActive: true }) },
    customer: { findFirst: async () => ({ id: 'c1' }) },
  };
  const alerts: string[] = [];
  const svc = new ApiKeysService(prisma as never, { log: async (a: { action: string; status?: string }) => void audits.push(a) } as never, { notifyOrganization: async (_o: string, a: { title: string }) => (alerts.push(a.title), 1) } as never);
  return { svc, updates, audits, alerts };
}

const good = { id: 'k1', organizationId: 'o1', name: 'WHMCS', prefix: 'ABCDEFGHJKLM', keyHash: sha256(RAW), scopes: ['servers:read'], customerId: null, allowedIps: [], expiresAt: null, revokedAt: null, lastUsedAt: null, lastUsedIp: null, createdById: 'u1' };

describe('API keys', () => {
  it('accepts the right key and records when it was used', async () => {
    const { svc, updates } = service(good);
    await expect(svc.authenticate(RAW, '203.0.113.5')).resolves.toMatchObject({ id: 'k1', organizationId: 'o1', scopes: ['servers:read'] });
    expect(updates).toHaveLength(1);
  });

  it('refuses wrong, malformed, revoked and expired keys the same way', async () => {
    for (const [row, raw] of [
      [good, RAW.slice(0, -1) + 'b'],
      [good, 'not-a-key'],
      [{ ...good, revokedAt: new Date() }, RAW],
      [{ ...good, expiresAt: new Date(Date.now() - 1) }, RAW],
      [null, RAW],
    ] as const) {
      await expect(service(row as never).svc.authenticate(raw, '203.0.113.5')).rejects.toThrow(new UnauthorizedException('API key is not valid'));
    }
  });

  it('stops working when its creator is no longer an admin', async () => {
    await expect(service(good, 'MEMBER').svc.authenticate(RAW, '203.0.113.5')).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(service(good, '').svc.authenticate(RAW, '203.0.113.5')).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('only works from allowed addresses when a list is set', async () => {
    const { svc, audits, alerts } = service({ ...good, allowedIps: ['198.51.100.0/24', '2001:db8::1'] });
    await expect(svc.authenticate(RAW, '198.51.100.77')).resolves.toBeTruthy();
    await expect(svc.authenticate(RAW, '::ffff:198.51.100.8')).resolves.toBeTruthy();
    await expect(svc.authenticate(RAW, '203.0.113.5')).rejects.toBeInstanceOf(ForbiddenException);
    expect(audits.some((a) => a.action === 'API_KEY_BLOCKED_IP')).toBe(true);
    expect(alerts).toContain('API key used from an unknown address');
  });

  it('checks IP list entries', () => {
    expect(validAllowEntry('203.0.113.7')).toBe(true);
    expect(validAllowEntry('203.0.113.0/24')).toBe(true);
    expect(validAllowEntry('2001:db8::1')).toBe(true);
    expect(validAllowEntry('203.0.113.0/33')).toBe(false);
    expect(validAllowEntry('example.com')).toBe(false);
    expect(ipAllowed('10.0.0.5', [])).toBe(true);
    expect(ipAllowed('10.0.0.5', ['0.0.0.0/0'])).toBe(true);
    expect(ipAllowed(undefined, ['10.0.0.5'])).toBe(false);
  });

  it('refuses a customer-tied key that could provision or sign people in', async () => {
    const { svc } = service(good);
    (svc as unknown as { proveIdentity: () => Promise<void> }).proveIdentity = async () => undefined;
    await expect(svc.create('o1', { sub: 'u1' }, { name: 'x', scopes: ['provision'], customerId: 'c1', password: 'p' })).rejects.toThrow('cannot provision');
    await expect(svc.create('o1', { sub: 'u1' }, { name: 'x', scopes: ['fly'], password: 'p' })).rejects.toThrow('Scopes must be');
    await expect(svc.create('o1', { sub: 'u1' }, { name: 'x', scopes: ['power'], allowedIps: ['example.com'], password: 'p' })).rejects.toThrow('not an IP');
    const made = await svc.create('o1', { sub: 'u1' }, { name: 'WHMCS', scopes: ['power', 'power'], password: 'p' });
    expect(made.key).toMatch(/^iwk_[A-Za-z0-9]{12}_[A-Za-z0-9]{40}$/);
    expect(made.scopes).toEqual(['power']);
  });
});

describe('access of keys and suspended servers', () => {
  const server = { id: 'a1', customerId: 'c1' };
  it('gives a key only its scopes and its customer', () => {
    const k = buildKeyAccess({ scopes: ['servers:read', 'power'], customerId: 'c1' });
    expect(k.can(server, 'view')).toBe(true);
    expect(k.can(server, 'power')).toBe(true);
    expect(k.can(server, 'kvm')).toBe(false);
    expect(k.can(server, 'manage')).toBe(false);
    expect(k.can({ id: 'a2', customerId: 'c2' }, 'view')).toBe(false);
    expect(k.where).toEqual({ customerId: 'c1' });
  });

  it('lets customers and keys look at a suspended server but not act on it; staff are not affected', () => {
    const suspended = { ...server, suspendedAt: new Date() };
    const cust = buildAccess({ role: 'CUSTOMER', isSuperAdmin: false, policies: [], customer: { id: 'c1', permissions: ['view', 'hardware', 'power', 'kvm'], isActive: true } });
    expect(cust.can(suspended, 'view')).toBe(true);
    expect(cust.can(suspended, 'power')).toBe(false);
    expect(cust.can(suspended, 'kvm')).toBe(false);
    const key = buildKeyAccess({ scopes: ['servers:read', 'power', 'console', 'provision'] });
    expect(key.can(suspended, 'power')).toBe(false);
    expect(key.can(suspended, 'manage')).toBe(true); // to unsuspend or terminate
    expect(buildAccess({ role: 'ADMIN', isSuperAdmin: false, policies: [] }).can(suspended, 'power')).toBe(true);
  });
});
