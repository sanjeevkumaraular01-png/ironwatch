import { InboxService } from './inbox.service';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';

const user = (orgRole: string, isSuperAdmin = false) => ({ sub: 'u1', email: 'a@b.c', isSuperAdmin, orgId: 'org1', orgRole }) as unknown as JwtPayload;

function setup(access: { unrestricted: boolean; where?: object } | null) {
  const prisma = {
    asset: { findMany: jest.fn().mockResolvedValue([{ id: 'a1' }, { id: 'a2' }]) },
    user: { findUnique: jest.fn().mockResolvedValue({ notificationsSeenAt: null }), update: jest.fn() },
    appNotification: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0), findFirst: jest.fn() },
    appNotificationRead: { upsert: jest.fn(), deleteMany: jest.fn() },
  };
  const svc = new InboxService(prisma as never, { current: () => (access ? Promise.resolve(access) : null) } as never);
  return { svc, prisma };
}
const whereOf = (prisma: ReturnType<typeof setup>['prisma']) => JSON.stringify(prisma.appNotification.findMany.mock.calls[0][0].where);

describe('notification center: who sees what', () => {
  it('owners and admins see every notice of their organization', async () => {
    const { svc, prisma } = setup({ unrestricted: true });
    await svc.list(user('ADMIN'), 'org1', {});
    const w = whereOf(prisma);
    expect(w).toContain('"organizationId":"org1"');
    expect(w).not.toContain('"organizationId":null');
    expect(w).not.toContain('assetId');
  });

  it('super admins also see notices about IronWatch itself', async () => {
    const { svc, prisma } = setup({ unrestricted: true });
    await svc.list(user('OWNER', true), 'org1', {});
    expect(whereOf(prisma)).toContain('"organizationId":null');
  });

  it('members see only notices about servers, not security or reports', async () => {
    const { svc, prisma } = setup({ unrestricted: true });
    await svc.list(user('MEMBER'), 'org1', {});
    expect(whereOf(prisma)).toContain('"assetId":{"not":null}');
  });

  it('members limited to some servers see only notices about those servers', async () => {
    const { svc, prisma } = setup({ unrestricted: false, where: { datacenter: 'Sector 80' } });
    await svc.list(user('VIEWER'), 'org1', {});
    expect(prisma.asset.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'org1', datacenter: 'Sector 80' } }));
    expect(whereOf(prisma)).toContain('"assetId":{"in":["a1","a2"]}');
  });

  it('cannot mark a notice read that the person may not see', async () => {
    const { svc, prisma } = setup({ unrestricted: true });
    prisma.appNotification.findFirst.mockResolvedValue(null);
    await expect(svc.markRead(user('MEMBER'), 'org1', 'n9')).rejects.toThrow('Notification not found');
    expect(prisma.appNotificationRead.upsert).not.toHaveBeenCalled();
  });

  it('counts notices before "mark all as read" as read', async () => {
    const seen = new Date('2026-10-29T10:00:00Z');
    const { svc, prisma } = setup({ unrestricted: true });
    prisma.user.findUnique.mockResolvedValue({ notificationsSeenAt: seen });
    prisma.appNotification.findMany.mockResolvedValue([
      { id: 'old', createdAt: new Date('2026-10-29T09:00:00Z'), reads: [] },
      { id: 'new', createdAt: new Date('2026-10-29T11:00:00Z'), reads: [] },
      { id: 'clicked', createdAt: new Date('2026-10-29T12:00:00Z'), reads: [{ readAt: new Date() }] },
    ]);
    const r = await svc.list(user('ADMIN'), 'org1', {});
    expect(r.items.map((i) => [i.id, i.read])).toEqual([
      ['old', true],
      ['new', false],
      ['clicked', true],
    ]);
  });
});
