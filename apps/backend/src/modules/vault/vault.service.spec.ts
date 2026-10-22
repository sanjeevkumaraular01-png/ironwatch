import { ForbiddenException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { EncryptionUtil } from '../../common/utils/encryption.util';
import { VaultService, newBmcPassword, weaknesses } from './vault.service';

const KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

/** A BMC with one account; `applies` = whether a PATCHed password takes effect. */
function fakeBmc(opts: { password: string; applies?: boolean; refusePatch?: boolean }) {
  const bmc = { password: opts.password };
  const accounts = { '/AccountService': { Accounts: { '@odata.id': '/redfish/v1/AccountService/Accounts' } }, '/AccountService/Accounts': { Members: [{ '@odata.id': '/redfish/v1/AccountService/Accounts/2' }] }, '/AccountService/Accounts/2': { UserName: 'root' } } as Record<string, unknown>;
  const admin = {
    get: async (p: string) => (p === '/' ? { data: { AccountService: { '@odata.id': '/redfish/v1/AccountService' } } } : { data: accounts[p] }),
    patch: async (_p: string, body: { Password: string }) => {
      if (opts.refusePatch) throw Object.assign(new Error('400'), { isAxiosError: true, response: { status: 400, data: { error: { message: 'Password does not meet the rules' } } } });
      if (opts.applies !== false) bmc.password = body.Password;
      return { data: {} };
    },
  };
  const as = (password: string) => ({
    get: async () => {
      if (password !== bmc.password) throw Object.assign(new Error('401'), { response: { status: 401 } });
      return { data: {} };
    },
  });
  return { bmc, redfish: { openClient: async () => admin, openClientAs: async (_a: string, _o: string, _u: string, pw: string) => as(pw) } };
}

function service(redfish: unknown, stored: string) {
  const writes: unknown[] = [];
  const cred = { id: 'c1', type: 'REDFISH', username: 'root', password: EncryptionUtil.encrypt(stored, KEY), asset: { id: 'a1', hostname: 'Dell', customerId: null, datacenter: null, rack: null, tags: [] } };
  const prisma = {
    assetCredential: { findFirst: async () => cred, update: (q: unknown) => (writes.push(q), q) },
    credentialHistory: { create: (q: unknown) => (writes.push({ history: q }), q) },
    $transaction: async (ops: unknown[]) => ops,
    user: { findUnique: jest.fn() },
    organizationMember: { findFirst: jest.fn() },
  };
  const svc = new VaultService(
    prisma as never,
    { get: () => KEY } as never,
    redfish as never,
    { assertCan: async () => undefined, assetWhere: async () => ({}) } as never,
    { log: async () => undefined } as never,
    { notifyOrganization: async () => 0 } as never,
  );
  // speed up the confirmation retries
  (svc as unknown as { works: (...a: unknown[]) => Promise<boolean> }).works = async (_a, _o, u, pw) => {
    try {
      await (await (redfish as { openClientAs: (...x: unknown[]) => Promise<{ get: () => Promise<unknown> }> }).openClientAs('a1', 'o1', u, pw)).get();
      return true;
    } catch {
      return false;
    }
  };
  return { svc, writes, prisma };
}

describe('password vault', () => {
  it('flags factory defaults, short, username-equal and letters-only passwords', () => {
    expect(weaknesses('calvin', 'root')).toContain('factory default or well-known password');
    expect(weaknesses('Administrator', 'Administrator')).toEqual(expect.arrayContaining(['same as the username']));
    expect(weaknesses('abcdefghijkl', 'root')).toEqual(['needs both letters and numbers']);
    expect(weaknesses('Xk7mP2qR9sT4', 'root')).toEqual([]);
  });

  it('makes 16-character passwords every BMC accepts', () => {
    for (let i = 0; i < 30; i++) {
      const p = newBmcPassword();
      expect(p).toMatch(/^[A-Za-z2-9]{16}$/);
      expect(weaknesses(p, 'root')).toEqual([]);
    }
  });

  it('stores the new password only after a login with it works, and keeps the old one in history', async () => {
    const { bmc, redfish } = fakeBmc({ password: 'calvin' });
    const { svc, writes } = service(redfish, 'calvin');
    const r = await svc.rotate('c1', 'o1');
    expect(r.status).toBe('ok');
    expect(bmc.password).not.toBe('calvin');
    const update = writes.find((w) => (w as { data?: { password?: string } }).data?.password) as { data: { password: string; rotationStatus: string } };
    expect(EncryptionUtil.decrypt(update.data.password, KEY)).toBe(bmc.password);
    expect(writes.some((w) => (w as { history?: unknown }).history)).toBe(true);
  });

  it('changes nothing when the BMC refuses the new password', async () => {
    const { bmc, redfish } = fakeBmc({ password: 'calvin', refusePatch: true });
    const { svc, writes } = service(redfish, 'calvin');
    const r = await svc.rotate('c1', 'o1');
    expect(r).toMatchObject({ status: 'failed' });
    expect(r.error).toContain('Password does not meet the rules');
    expect(bmc.password).toBe('calvin');
    expect(writes.some((w) => (w as { data?: { password?: string } }).data?.password)).toBe(false);
  });

  it('keeps the old password when the BMC said yes but did not apply it', async () => {
    const { redfish } = fakeBmc({ password: 'calvin', applies: false });
    const { svc, writes } = service(redfish, 'calvin');
    const r = await svc.rotate('c1', 'o1');
    expect(r.status).toBe('failed');
    expect(writes.some((w) => (w as { data?: { password?: string } }).data?.password)).toBe(false);
  });

  it('reveals a password only to an owner who proves their own password', async () => {
    const { redfish } = fakeBmc({ password: 'calvin' });
    const { svc, prisma } = service(redfish, 'S3cret-bmc-pw');
    prisma.user.findUnique.mockResolvedValue({ passwordHash: await argon2.hash('Owner-pass-123'), mfaEnabled: false });
    prisma.organizationMember.findFirst.mockResolvedValue({ role: 'ADMIN' });
    await expect(svc.reveal('c1', 'o1', { sub: 'u1' }, { password: 'Owner-pass-123' })).rejects.toBeInstanceOf(ForbiddenException);
    prisma.organizationMember.findFirst.mockResolvedValue({ role: 'OWNER' });
    await expect(svc.reveal('c1', 'o1', { sub: 'u1' }, { password: 'wrong' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.reveal('c1', 'o1', { sub: 'u1' }, { password: 'Owner-pass-123' })).resolves.toEqual({ username: 'root', password: 'S3cret-bmc-pw' });
  });
});
