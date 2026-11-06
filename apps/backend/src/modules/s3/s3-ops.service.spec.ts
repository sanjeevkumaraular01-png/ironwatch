import { S3OpsService } from './s3-ops.service';
import { EncryptionUtil } from '../../common/utils/encryption.util';

const KEY = 'c'.repeat(64);

describe('S3 operations service', () => {
  const node = {
    id: 'n1',
    organizationId: 'o1',
    name: 'Lab',
    state: 'ONLINE',
    lastError: null,
    announced: {},
    s3Url: 'http://s3-lab:8333',
    iamUrl: null,
    filerUrl: 'http://s3-lab:8888',
    masterUrl: null,
    adminAccessKey: 'a',
    adminSecretKey: EncryptionUtil.encrypt('s', KEY),
    targets: [{ name: 'SSD', diskType: 'ssd', capacityBytes: BigInt(1000), usedBytes: BigInt(900) }],
  };
  const make = (listBuckets: () => Promise<string[]>) => {
    const prisma = {
      s3Node: { update: jest.fn(async () => ({})), findMany: jest.fn(async () => [node]) },
      s3Bucket: { findMany: jest.fn(async () => [{ id: 'b1', organizationId: 'o1', sizeBytes: BigInt(42), objectCount: 2 }]) },
      s3UsageDaily: { upsert: jest.fn(async () => ({})), findMany: jest.fn(async () => []) },
    };
    const notifications = { notifyOrganization: jest.fn(async () => 1) };
    const service = new S3OpsService(prisma as never, { assertUnrestricted: async () => undefined } as never, notifications as never, { get: () => KEY } as never);
    service.engineFactory = () => ({ listBuckets }) as never;
    return { service, prisma, notifications };
  };

  it('runs the S3 check, announces a full disk once, and records the day', async () => {
    const { service, prisma, notifications } = make(async () => ['a']);
    const r = await service.checkNode(node as never);
    expect(r).toEqual({ probeState: 'OK', notices: 1 });
    expect(notifications.notifyOrganization).toHaveBeenCalledWith('o1', expect.objectContaining({ title: 'SSD disk on Lab is 90% full', severity: 'WARNING', link: '/s3' }));
    expect(prisma.s3Node.update).toHaveBeenCalledWith({ where: { id: 'n1' }, data: expect.objectContaining({ probeState: 'OK', probeError: null, announced: { 'disk:ssd': 'warning' } }) });
    // the same state again: nothing new is said
    notifications.notifyOrganization.mockClear();
    await service.checkNode({ ...node, announced: { 'disk:ssd': 'warning' } } as never);
    expect(notifications.notifyOrganization).not.toHaveBeenCalled();
    await service.recordUsage();
    expect(prisma.s3UsageDaily.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ bucketId: 'b1', bytes: BigInt(42), objects: 2 }) }));
  });

  it('announces a failed S3 check with its reason', async () => {
    const { service, notifications } = make(async () => {
      throw new Error('InvalidAccessKeyId');
    });
    const r = await service.checkNode({ ...node, targets: [] } as never);
    expect(r.probeState).toBe('FAIL');
    expect(notifications.notifyOrganization).toHaveBeenCalledWith('o1', expect.objectContaining({ title: 'S3 on Lab refuses the admin key', severity: 'CRITICAL', message: expect.stringContaining('InvalidAccessKeyId') }));
  });

  it('adds egress to today and sums usage per bucket', async () => {
    const { service, prisma } = make(async () => []);
    await service.recordEgress('o1', 'b1', 1234);
    expect(prisma.s3UsageDaily.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { egressBytes: { increment: BigInt(1234) }, downloads: { increment: 1 } } }));
    prisma.s3Bucket.findMany.mockResolvedValue([{ id: 'b1', name: 'docs', sizeBytes: BigInt(50), objectCount: 3, node: { name: 'Lab' } }] as never);
    prisma.s3UsageDaily.findMany.mockResolvedValue([
      { bucketId: 'b1', date: new Date('2026-11-05'), bytes: BigInt(40), objects: 2, egressBytes: BigInt(100), downloads: 1 },
      { bucketId: 'b1', date: new Date('2026-11-06'), bytes: BigInt(60), objects: 3, egressBytes: BigInt(300), downloads: 2 },
    ] as never);
    const [u] = await service.usage('o1', 30);
    expect(u).toMatchObject({ name: 'docs', bytes: 50, avgBytes: 50, egressBytes: 400, downloads: 3 });
    expect(u.days.map((d) => d.date)).toEqual(['2026-11-05', '2026-11-06']);
    expect((await service.usageCsv('o1', 30)).split('\n')[1]).toBe('"docs","Lab","2026-11-05","40","2","100","1"');
  });
});
