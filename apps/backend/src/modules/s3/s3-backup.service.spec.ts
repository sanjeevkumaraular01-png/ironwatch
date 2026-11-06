import { S3BackupService } from './s3-backup.service';
import { EncryptionUtil } from '../../common/utils/encryption.util';

const KEY = 'b'.repeat(64);

/** A backup: what the bucket holds goes to the destination, what the destination holds comes back on restore. */
describe('S3 backups', () => {
  const node = { id: 'n1', name: 'lab', s3Url: 'http://s3-lab:8333', endpoint: 'http://s3-lab:8333', filerUrl: 'http://s3-lab:8888', masterUrl: null, iamUrl: null, adminAccessKey: 'a', adminSecretKey: EncryptionUtil.encrypt('s', KEY) };
  const bucket = { id: 'b1', organizationId: 'o1', name: 'docs', node };
  const backup = { id: 'bk1', organizationId: 'o1', bucketId: 'b1', name: 'docs to B2', destEndpoint: 'https://s3.eu.backblazeb2.com', destRegion: 'eu', destBucket: 'webyne-backups', destPrefix: 'docs', destAccessKey: 'k', destSecretKey: EncryptionUtil.encrypt('ks', KEY), destPathStyle: true, everyHours: 24, enabled: true, lastRunAt: null, bucket };

  // Objects "stored" on each side: the engine's S3 client and the destination client are told apart by a tag
  const sourceObjects = [{ key: 'a.pdf', size: 3, lastModified: new Date('2026-11-01') }, { key: 'reports/q1.pdf', size: 5, lastModified: new Date('2026-11-05') }];
  const destObjects = [{ key: 'docs/a.pdf', size: 3, lastModified: new Date('2026-11-02') }, { key: 'docs/old.bin', size: 9, lastModified: new Date('2026-10-01') }];

  const makeService = () => {
    const runs = new Map<string, Record<string, unknown>>();
    const prisma = {
      s3Backup: {
        findUnique: jest.fn(async () => backup),
        findFirst: jest.fn(async () => backup),
        findMany: jest.fn(async () => [backup]),
        update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ ...backup, ...data })),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'bk2', ...data })),
      },
      s3BackupRun: {
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => runs.get(where.id) ?? null),
        findFirst: jest.fn(async () => null),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const r = { id: `r${runs.size + 1}`, status: 'RUNNING', startedAt: new Date(), ...data };
          runs.set(r.id, r);
          return r;
        }),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          runs.set(where.id, { ...runs.get(where.id), ...data });
          return runs.get(where.id);
        }),
      },
      s3Bucket: { findFirst: jest.fn(async () => bucket) },
    };
    const queue = { add: jest.fn(async () => ({ id: 'q1' })) };
    const audit = { log: jest.fn(async () => undefined) };
    const notifications = { notifyOrganization: jest.fn(async () => 1) };
    const service = new S3BackupService(prisma as never, audit as never, notifications as never, queue as never, { get: () => KEY } as never);
    const copies: string[] = [];
    const engine = {
      s3: { tag: 'source' },
      getObject: jest.fn(async (b: string, k: string) => ({ body: `<${b}/${k}>`, contentType: 'application/pdf', contentLength: 3 })),
      putObjectTo: jest.fn(async (_c: unknown, b: string, k: string) => void copies.push(`→ ${b}/${k}`)),
      getObjectFrom: jest.fn(async (_c: unknown, b: string, k: string) => ({ body: `<${b}/${k}>`, contentType: null, contentLength: 9 })),
      putObject: jest.fn(async (b: string, k: string) => void copies.push(`← ${b}/${k}`)),
    };
    service.engineFactory = () => engine as never;
    service.destFactory = () => ({ tag: 'dest', send: jest.fn(async () => ({})) }) as never;
    service.lister = (async (client: unknown) => ((client as { tag: string }).tag === 'source' ? sourceObjects : destObjects)) as never;
    return { service, prisma, queue, audit, notifications, copies, runs };
  };
  const admin = { sub: 'u1', orgRole: 'ADMIN' };

  it('copies to the destination only what it lacks, and reports the run', async () => {
    const { service, copies, runs, prisma } = makeService();
    const { runId } = await service.start('bk1', 'o1', 'BACKUP', admin);
    expect(prisma.s3Backup.update).toHaveBeenCalledWith({ where: { id: 'bk1' }, data: expect.objectContaining({ lastStatus: 'RUNNING' }) });
    await service.execute({ backupId: 'bk1', runId, kind: 'BACKUP' });
    expect(copies).toEqual(['→ webyne-backups/docs/reports/q1.pdf']); // a.pdf is already there in the same size
    expect(runs.get(runId)).toMatchObject({ status: 'OK', scanned: 2, copied: 1, skipped: 1 });
    expect(prisma.s3Backup.update).toHaveBeenLastCalledWith({ where: { id: 'bk1' }, data: expect.objectContaining({ lastStatus: 'OK', lastObjects: 2 }) });
  });

  it('restores what the bucket lacks from the destination, under the prefix only', async () => {
    const { service, copies, runs } = makeService();
    const { runId } = await service.start('bk1', 'o1', 'RESTORE', admin);
    await service.execute({ backupId: 'bk1', runId, kind: 'RESTORE', prefix: '' });
    expect(copies).toEqual(['← docs/old.bin']); // a.pdf is in the bucket already; old.bin only at the destination
    expect(runs.get(runId)).toMatchObject({ status: 'OK', copied: 1, skipped: 1 });
  });

  it('refuses a destination on the same node, a second run while one runs, and tells people when a run fails', async () => {
    const { service, prisma, notifications, runs } = makeService();
    await expect(service.create('o1', { bucketId: 'b1', name: 'x', destEndpoint: 'http://s3-lab:8333', destBucket: 'b', destAccessKey: 'k', destSecretKey: 's' }, admin)).rejects.toThrow('outside this node');
    await expect(service.create('o1', { bucketId: 'b1', name: 'x', destEndpoint: 'not a url', destBucket: 'b', destAccessKey: 'k', destSecretKey: 's' }, admin)).rejects.toThrow('must be a URL');
    const made = await service.create('o1', { bucketId: 'b1', name: 'docs to B2', destEndpoint: 'https://s3.eu.backblazeb2.com/', destBucket: 'webyne-backups', destPrefix: '/docs', destAccessKey: 'k', destSecretKey: 'secret' }, admin);
    expect(made.id).toBe('bk2');
    const stored = prisma.s3Backup.create.mock.calls[0][0].data as { destSecretKey: string; destPrefix: string; destEndpoint: string };
    expect(stored.destEndpoint).toBe('https://s3.eu.backblazeb2.com');
    expect(stored.destPrefix).toBe('docs');
    expect(EncryptionUtil.decrypt(stored.destSecretKey, KEY)).toBe('secret');
    await expect(service.start('bk1', 'o1', 'BACKUP', { sub: 'm', orgRole: 'MEMBER' })).rejects.toThrow('Only an owner or administrator');
    prisma.s3BackupRun.findFirst.mockResolvedValueOnce({ id: 'busy', kind: 'BACKUP', startedAt: new Date() });
    await expect(service.start('bk1', 'o1', 'BACKUP', admin)).rejects.toThrow('still running');
    const { runId } = await service.start('bk1', 'o1', 'BACKUP', admin);
    service.lister = (async () => { throw new Error('AccessDenied at the destination'); }) as never;
    await service.execute({ backupId: 'bk1', runId, kind: 'BACKUP' });
    expect(runs.get(runId)).toMatchObject({ status: 'FAILED', error: 'AccessDenied at the destination' });
    expect(notifications.notifyOrganization).toHaveBeenCalledWith('o1', expect.objectContaining({ title: 'Backup "docs to B2" failed', severity: 'WARNING' }));
  });
});
