import { jest } from '@jest/globals';

const webpushMock = {
  generateVAPIDKeys: jest.fn(() => ({ publicKey: 'PUB', privateKey: 'PRIV' })),
  sendNotification: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
};
jest.unstable_mockModule('web-push', () => ({ ...webpushMock, default: webpushMock }));

const send = webpushMock.sendNotification as unknown as jest.Mock;
const { PushService } = await import('./push.service');

describe('PushService', () => {
  const sub = (id: string, userId: string, minSeverity = 'WARNING', isSuperAdmin = false) => ({
    id,
    userId,
    organizationId: 'org1',
    endpoint: `https://push.example/${id}`,
    p256dh: 'k',
    auth: 'a',
    minSeverity,
    user: { isActive: true, isSuperAdmin },
  });
  const roles: Record<string, string> = { admin: 'ADMIN', viewer: 'VIEWER', cust: 'CUSTOMER', limited: 'MEMBER' };
  let prisma: Record<string, Record<string, jest.Mock>>;
  let access: { load: jest.Mock };
  let fcm: { enabled: boolean; projectId: string | null; send: jest.Mock<(...args: unknown[]) => Promise<void>> };
  let service: PushService;

  beforeEach(() => {
    send.mockReset().mockResolvedValue({ statusCode: 201 });
    prisma = {
      pushSubscription: { findMany: jest.fn(), update: jest.fn().mockResolvedValue({}), delete: jest.fn().mockResolvedValue({}) },
      mobileDevice: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn().mockResolvedValue({}), delete: jest.fn().mockResolvedValue({}) },
      organizationMember: { findFirst: jest.fn(({ where }) => Promise.resolve(roles[where.userId] ? { role: roles[where.userId] } : null)) },
      asset: { findUnique: jest.fn().mockResolvedValue({ id: 'a1', organizationId: 'org1', customerId: 'c1', datacenter: 'DC1', rack: null, tags: [] }) },
      appKey: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({}) },
    };
    // "limited" may only see DC2 servers
    access = { load: jest.fn((userId: string) => Promise.resolve({ can: () => userId !== 'limited' })) };
    const config = { get: (k: string) => (k === 'app.encryptionKey' ? 'ab'.repeat(32) : 'https://iw.example.com') };
    fcm = { enabled: true, projectId: 'iw-test', send: jest.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined) };
    service = new PushService(prisma as never, config as never, access as never, fcm as never);
  });
  const phone = (id: string, userId: string, minSeverity = 'WARNING') => ({ id, token: `fcm-${id}`, userId, organizationId: 'org1', minSeverity, user: { isActive: true, isSuperAdmin: false } });

  const alert = (severity: 'INFO' | 'WARNING' | 'CRITICAL', assetId?: string) => ({ title: 'Fan failed', message: 'FAN3 0 RPM', severity, assetId, assetHostname: 'gpu-07', timestamp: new Date() });

  it('sends server alerts to people who may see the server, at or above their chosen severity', async () => {
    prisma.pushSubscription.findMany.mockResolvedValue([sub('s1', 'admin'), sub('s2', 'limited'), sub('s3', 'viewer', 'CRITICAL'), sub('s4', 'cust')]);
    const sent = await service.notify('org1', alert('WARNING', 'a1'));
    expect(sent).toBe(2);
    const targets = send.mock.calls.map((c) => c[0].endpoint);
    expect(targets).toEqual(['https://push.example/s1', 'https://push.example/s4']);
    const payloads = send.mock.calls.map((c) => JSON.parse(c[1]));
    expect(payloads[0]).toMatchObject({ title: 'Warning: Fan failed', body: 'gpu-07: FAN3 0 RPM', url: '/assets/a1', severity: 'WARNING' });
    // Customers open their portal, not the staff console
    expect(payloads[1].url).toBe('/portal');
  });

  it('sends organization-wide notices only to owners and admins', async () => {
    prisma.pushSubscription.findMany.mockResolvedValue([sub('s1', 'admin', 'INFO'), sub('s2', 'viewer', 'INFO'), sub('s4', 'cust', 'INFO')]);
    expect(await service.notify('org1', alert('CRITICAL'))).toBe(1);
    expect(send.mock.calls[0][0].endpoint).toBe('https://push.example/s1');
    expect(JSON.parse(send.mock.calls[0][1]).url).toBe('/alerts');
  });

  it('removes a device the push service no longer knows', async () => {
    prisma.pushSubscription.findMany.mockResolvedValue([sub('s1', 'admin')]);
    send.mockRejectedValue(Object.assign(new Error('Gone'), { statusCode: 410 }));
    expect(await service.notify('org1', alert('CRITICAL', 'a1'))).toBe(0);
    expect(prisma.pushSubscription.delete).toHaveBeenCalledWith({ where: { id: 's1' } });
  });

  it('creates the key pair once and keeps it encrypted', async () => {
    const { publicKey } = await service.publicKey();
    expect(publicKey).toBe('PUB');
    const stored = prisma.appKey.create.mock.calls[0][0].data;
    expect(stored.name).toBe('vapid');
    expect(stored.value).not.toContain('PRIV');
    await service.publicKey();
    expect(prisma.appKey.create).toHaveBeenCalledTimes(1);
  });

  it('sends the same alert to phones through FCM, with the same audience rules', async () => {
    prisma.pushSubscription.findMany.mockResolvedValue([sub('s1', 'admin')]);
    prisma.mobileDevice.findMany.mockResolvedValue([phone('p1', 'admin'), phone('p2', 'limited'), phone('p3', 'viewer', 'CRITICAL'), phone('p4', 'cust')]);
    expect(await service.notify('org1', alert('WARNING', 'a1'))).toBe(3);
    expect(fcm.send.mock.calls.map((c) => c[0])).toEqual(['fcm-p1', 'fcm-p4']);
    expect(fcm.send.mock.calls[0][1]).toMatchObject({ title: 'Warning: Fan failed', url: '/assets/a1', severity: 'WARNING' });
    expect(fcm.send.mock.calls[1][1]).toMatchObject({ url: '/portal' });
    expect(prisma.mobileDevice.update).toHaveBeenCalledTimes(2);
  });

  it('forgets a phone whose token Firebase no longer knows, and skips phones when FCM is off', async () => {
    const { UnregisteredTokenError } = await import('./fcm.service');
    prisma.pushSubscription.findMany.mockResolvedValue([]);
    prisma.mobileDevice.findMany.mockResolvedValue([phone('p1', 'admin')]);
    fcm.send.mockRejectedValue(new UnregisteredTokenError('UNREGISTERED'));
    expect(await service.notify('org1', alert('CRITICAL', 'a1'))).toBe(0);
    expect(prisma.mobileDevice.delete).toHaveBeenCalledWith({ where: { id: 'p1' } });
    fcm.enabled = false;
    prisma.mobileDevice.findMany.mockClear();
    await service.notify('org1', alert('CRITICAL', 'a1'));
    expect(prisma.mobileDevice.findMany).not.toHaveBeenCalled();
  });
});
