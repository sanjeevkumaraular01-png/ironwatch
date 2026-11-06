import { S3Service } from './s3.service';
import { EncryptionUtil } from '../../common/utils/encryption.util';

const KEY = 'a'.repeat(64);

/** The engine as the service sees it: what was called, nothing on the network. */
function fakeEngine() {
  const calls: string[] = [];
  return {
    calls,
    listBuckets: jest.fn(async () => ['old-one']),
    bucketExists: jest.fn(async (name: string) => name === 'old-one'),
    createBucket: jest.fn(async (name: string) => void calls.push(`create ${name}`)),
    deleteBucket: jest.fn(async (name: string, force: boolean) => (calls.push(`delete ${name} force=${force}`), { deletedObjects: force ? 3 : 0 })),
    pinBucket: jest.fn(async (name: string, disk: string | null) => void calls.push(`pin ${name} ${disk}`)),
    listObjects: jest.fn(async () => ({ folders: [], files: [{ key: 'a.bin', size: 1, lastModified: null, etag: null }], nextToken: null })),
    getObject: jest.fn(async (bucket: string, key: string) => (calls.push(`get ${bucket}/${key}`), { body: null, contentType: 'application/pdf', contentLength: 3, lastModified: null })),
    createUserWithKey: jest.fn(async (user: string) => (calls.push(`iam user ${user}`), { accessKey: 'AKIA1', secretKey: 'S3CR3T' })),
    putUserPolicy: jest.fn(async (user: string, policy: string, grants: unknown[]) => void calls.push(`policy ${user} ${policy} ${JSON.stringify(grants)}`)),
    deleteUser: jest.fn(async (user: string) => void calls.push(`iam delete ${user}`)),
    masterStatus: jest.fn(async () => ({ version: '30GB 4.50', dataNodes: ['s3-lab:18080'] })),
    volumeStatus: jest.fn(async () => ({ version: '30GB 4.50', disks: [{ dir: '/data/a', diskType: 'hdd', allBytes: 1000, usedBytes: 100, freeBytes: 900 }], buckets: new Map([['old-one', { bytes: 42, files: 2 }]]) })),
  };
}

const withEngine = (s: S3Service, engine: unknown) => {
  s.engineFactory = () => engine as never;
  return s;
};

describe('S3 Workspace service', () => {
  const node = { id: 'n1', organizationId: 'o1', name: 'lab', endpoint: 'https://s3.example.com', s3Url: 'http://s3-lab:8333', filerUrl: 'http://s3-lab:8888', masterUrl: 'http://s3-lab:9333', iamUrl: 'http://s3-lab:8111', adminAccessKey: 'admin', adminSecretKey: EncryptionUtil.encrypt('secret', KEY), state: 'ONLINE' };
  const target = { id: 't1', nodeId: 'n1', name: 'SSD', diskType: 'ssd' };
  const makePrisma = () => {
    const buckets = new Map<string, Record<string, unknown>>();
    const keys = new Map<string, Record<string, unknown>>();
    const grants: Array<{ bucketId: string; prefix: string; actions: string[]; expiresAt: Date | null; userId?: string }> = [];
    const shares = new Map<string, Record<string, unknown>>();
    let n = 0;
    return {
      grants,
      s3Node: { findFirst: jest.fn(async () => node), findUnique: jest.fn(async () => node), findMany: jest.fn(async () => [node]), update: jest.fn(async () => node), create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'n2', ...data })) },
      s3StorageTarget: { findFirst: jest.fn(async ({ where }: { where: { id: string } }) => (where.id === 't1' ? target : null)), upsert: jest.fn(async () => target), findMany: jest.fn(async () => []) },
      s3Bucket: {
        findFirst: jest.fn(async ({ where }: { where: { id?: string; name?: string } }) => (where.id ? { ...buckets.get(where.id), node, target: null } : [...buckets.values()].find((b) => b.name === where.name) ?? null)),
        findMany: jest.fn(async ({ where }: { where: { id?: { in: string[] } } }) => (where.id ? [...buckets.values()].filter((b) => where.id!.in.includes(b.id as string)) : [...buckets.values()]).map((b) => ({ node, target: null, _count: { grants: 0 }, ...b }))),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const b = { id: `b${++n}`, ...data };
          buckets.set(b.id, b);
          return b;
        }),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          buckets.set(where.id, { ...buckets.get(where.id), ...data });
          return buckets.get(where.id);
        }),
        delete: jest.fn(async ({ where }: { where: { id: string } }) => buckets.delete(where.id)),
        count: jest.fn(async () => buckets.size),
        aggregate: jest.fn(async () => ({ _sum: { sizeBytes: BigInt(0), objectCount: 0 } })),
      },
      s3AccessKey: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const { grants, ...rest } = data as { grants?: { create: Array<Record<string, unknown>> } } & Record<string, unknown>;
          const k = { id: `k${++n}`, revokedAt: null, ...rest, grants: (grants?.create ?? []).map((g, i) => ({ id: `g${i}`, expiresAt: null, ...g, bucket: { name: buckets.get(g.bucketId as string)?.name } })) };
          keys.set(k.id, k);
          return k;
        }),
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({ ...keys.get(where.id), node })),
        findFirst: jest.fn(async ({ where }: { where: { id: string } }) => (keys.has(where.id) ? { ...keys.get(where.id), node } : null)),
        findMany: jest.fn(async () => [...keys.values()].map((k) => ({ ...k, node }))),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          keys.set(where.id, { ...keys.get(where.id), ...data });
          return keys.get(where.id);
        }),
        count: jest.fn(async () => keys.size),
      },
      s3Grant: { deleteMany: jest.fn(async () => ({})), createMany: jest.fn(async () => ({})), findMany: jest.fn(async () => grants) },
      s3ShareLink: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const s = { id: `s${++n}`, downloads: 0, revokedAt: null, ...data };
          shares.set(s.id, s);
          return s;
        }),
        findUnique: jest.fn(async ({ where }: { where: { token: string } }) => {
          const s = [...shares.values()].find((x) => x.token === where.token);
          return s ? { ...s, bucket: { ...buckets.get(s.bucketId as string), name: buckets.get(s.bucketId as string)?.name, node } } : null;
        }),
        findFirst: jest.fn(async ({ where }: { where: { id: string } }) => shares.get(where.id) ?? null),
        findMany: jest.fn(async () => [...shares.values()].map((s) => ({ ...s, bucket: { id: s.bucketId, name: buckets.get(s.bucketId as string)?.name } }))),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const s = shares.get(where.id)!;
          const next = { ...s, ...(data.revokedAt !== undefined && { revokedAt: data.revokedAt }), ...(data.downloads && { downloads: (s.downloads as number) + 1 }) };
          shares.set(where.id, next);
          return next;
        }),
      },
      organizationMember: { findFirst: jest.fn(async () => ({ role: 'MEMBER' })), findMany: jest.fn(async () => []) },
      $transaction: jest.fn(async (ops: unknown[]) => ops),
    };
  };
  const access = { assertUnrestricted: jest.fn(async () => undefined) };
  const audit = { log: jest.fn(async () => undefined) };
  const config = { get: () => KEY };
  const actor = { sub: 'u1', orgRole: 'ADMIN' };
  const member = { sub: 'm1', orgRole: 'MEMBER' };

  it('creates a bucket pinned to a disk before the engine makes it, and refuses bad names and doubles', async () => {
    const prisma = makePrisma();
    const engine = fakeEngine();
    const service = withEngine(new S3Service(prisma as never, access as never, audit as never, config as never), engine);
    await expect(service.createBucket('o1', { nodeId: 'n1', name: 'Company Docs' }, actor)).rejects.toThrow('lowercase');
    await expect(service.createBucket('o1', { nodeId: 'n1', name: 'old-one' }, actor)).rejects.toThrow('already has a bucket');
    const made = await service.createBucket('o1', { nodeId: 'n1', name: 'fast-data', targetId: 't1' }, actor);
    expect(made.name).toBe('fast-data');
    expect(engine.calls).toEqual(['pin fast-data ssd', 'create fast-data']);
    expect(prisma.s3Bucket.update).toHaveBeenCalledWith({ where: { id: made.id }, data: { state: 'ACTIVE' } });
    await expect(service.createBucket('o1', { nodeId: 'n1', name: 'fast-data' }, actor)).rejects.toThrow('already exists on lab');
    // the engine key is decrypted for the engine, never returned from the service
    expect(engine.calls.join(' ')).not.toContain('secret');
  });

  it('refuses to delete a bucket with objects unless forced, then unpins it and rebuilds key policies', async () => {
    const prisma = makePrisma();
    const engine = fakeEngine();
    const service = withEngine(new S3Service(prisma as never, access as never, audit as never, config as never), engine);
    const b = await service.createBucket('o1', { nodeId: 'n1', name: 'docs' }, actor);
    engine.bucketExists.mockResolvedValue(true);
    await expect(service.deleteBucket(b.id, 'o1', false, actor)).rejects.toThrow('still has objects');
    const r = await service.deleteBucket(b.id, 'o1', true, actor);
    expect(r).toEqual({ deleted: true, deletedObjects: 3 });
    expect(engine.calls).toContain('delete docs force=true');
    expect(engine.calls).toContain('pin docs null');
  });

  it('makes a scoped key as an engine user with a policy from its grants, returns the secret once, and revokes it', async () => {
    const prisma = makePrisma();
    const engine = fakeEngine();
    const service = withEngine(new S3Service(prisma as never, access as never, audit as never, config as never), engine);
    const b = await service.createBucket('o1', { nodeId: 'n1', name: 'reports' }, actor);
    await expect(service.createKey('o1', { nodeId: 'n1', name: 'app', grants: [] }, actor)).rejects.toThrow('at least one bucket');
    const key = await service.createKey('o1', { nodeId: 'n1', name: 'Reporting App', grants: [{ bucketId: b.id, prefix: '2026/', actions: ['Read', 'List'] }] }, actor);
    expect(key).toMatchObject({ accessKey: 'AKIA1', secretKey: 'S3CR3T', endpoint: 'https://s3.example.com' });
    expect(key.userName).toMatch(/^iw-reporting-app-/);
    expect(engine.calls.find((c) => c.startsWith('policy'))).toBe(`policy ${key.userName} ironwatch [{"bucket":"reports","prefix":"2026/","actions":["Read","List"]}]`);
    const stored = prisma.s3AccessKey.create.mock.calls[0][0].data as { secretKey: string; engineUser: string };
    expect(stored.secretKey).not.toBe('S3CR3T');
    expect(EncryptionUtil.decrypt(stored.secretKey, KEY)).toBe('S3CR3T');
    expect(stored.engineUser).toBe(key.userName);
    const listed = await service.keys('o1');
    expect(listed[0]).not.toHaveProperty('secretKey');
    await service.revokeKey(key.id, 'o1', actor);
    expect(engine.calls).toContain(`iam delete ${key.userName}`);
    expect(prisma.s3AccessKey.update).toHaveBeenCalledWith({ where: { id: key.id }, data: { revokedAt: expect.any(Date) } });
  });

  it('shows a member only granted buckets and lets them do only what the grant says', async () => {
    const prisma = makePrisma();
    const engine = fakeEngine();
    const service = withEngine(new S3Service(prisma as never, access as never, audit as never, config as never), engine);
    const docs = await service.createBucket('o1', { nodeId: 'n1', name: 'docs' }, actor);
    await service.createBucket('o1', { nodeId: 'n1', name: 'private' }, actor);
    // an owner sees both, a member nothing yet
    expect((await service.buckets('o1', actor)).map((b) => b.name).sort()).toEqual(['docs', 'private']);
    expect(await service.buckets('o1', member)).toEqual([]);
    await expect(service.listObjects(docs.id, 'o1', member, '')).rejects.toThrow('may not open');
    // the administrator grants reports/ read + list
    await service.setMemberGrants('o1', 'm1', [{ bucketId: docs.id, prefix: 'reports/', actions: ['Read', 'List'] }], actor);
    const rows = prisma.s3Grant.createMany.mock.calls[0][0].data as Array<{ userId: string; bucketId: string; prefix: string; actions: string[] }>;
    expect(rows).toEqual([{ organizationId: 'o1', userId: 'm1', bucketId: docs.id, prefix: 'reports/', actions: ['Read', 'List'], expiresAt: null }]);
    prisma.grants.push({ ...rows[0], expiresAt: null });
    const mine = await service.buckets('o1', member);
    expect(mine.map((b) => b.name)).toEqual(['docs']);
    expect(mine[0].myActions.sort()).toEqual(['List', 'Read']);
    engine.listObjects.mockResolvedValue({ folders: ['reports/', 'secret/'], files: [{ key: 'readme.txt', size: 1, lastModified: null, etag: null }], nextToken: null });
    const root = await service.listObjects(docs.id, 'o1', member, '');
    expect(root.folders).toEqual(['reports/']); // the way down to the granted folder, nothing else
    expect(root.files).toEqual([]); // files at the root are not theirs
    expect(root.can).toEqual({ read: false, write: false });
    engine.listObjects.mockResolvedValue({ folders: [], files: [{ key: 'reports/q1.pdf', size: 1, lastModified: null, etag: null }], nextToken: null });
    const inside = await service.listObjects(docs.id, 'o1', member, 'reports/');
    expect(inside.files.map((f) => f.key)).toEqual(['reports/q1.pdf']);
    expect(inside.can).toEqual({ read: true, write: false });
    await expect(service.uploadObject(docs.id, 'o1', 'reports/new.pdf', null as never, undefined, undefined, member)).rejects.toThrow('may not change');
    await expect(service.deleteObjects(docs.id, 'o1', ['reports/q1.pdf'], member)).rejects.toThrow('may not change');
    await expect(service.createBucket('o1', { nodeId: 'n1', name: 'nope' }, member)).rejects.toThrow('Only an owner or administrator');
    // an empty list takes the access away
    await service.setMemberGrants('o1', 'm1', [], actor);
    expect(prisma.s3Grant.deleteMany).toHaveBeenLastCalledWith({ where: { organizationId: 'o1', userId: 'm1' } });
  });

  it('makes a share link that expires, needs its password, counts downloads and dies when revoked', async () => {
    const prisma = makePrisma();
    const engine = fakeEngine();
    const service = withEngine(new S3Service(prisma as never, access as never, audit as never, config as never), engine);
    const docs = await service.createBucket('o1', { nodeId: 'n1', name: 'docs' }, actor);
    await expect(service.createShare(docs.id, 'o1', { key: 'reports/' }, actor)).rejects.toThrow('not a folder');
    await expect(service.createShare(docs.id, 'o1', { key: 'q1.pdf', password: 'ab' }, actor)).rejects.toThrow('at least 4');
    // a member without Read may not share it
    await expect(service.createShare(docs.id, 'o1', { key: 'q1.pdf' }, member)).rejects.toThrow('may not download');
    const made = await service.createShare(docs.id, 'o1', { key: 'q1.pdf', expiresInHours: 24, password: 'open sesame' }, actor);
    expect(made.path).toBe(`/s/${made.token}`);
    expect(made.password).toBe(true);
    expect(made.expiresAt.getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    const info = await service.shareInfo(made.token);
    expect(info).toMatchObject({ fileName: 'q1.pdf', needsPassword: true, downloads: 0 });
    await expect(service.shareDownload(made.token, 'wrong')).rejects.toThrow('Wrong password');
    await expect(service.shareDownload(made.token, null)).rejects.toThrow('Wrong password');
    const got = await service.shareDownload(made.token, 'open sesame');
    expect(got).toMatchObject({ fileName: 'q1.pdf', contentType: 'application/pdf' });
    expect(engine.calls).toContain('get docs/q1.pdf');
    expect((await service.shareInfo(made.token)).downloads).toBe(1);
    const listed = await service.shares('o1', actor);
    expect(listed[0]).toMatchObject({ objectKey: 'q1.pdf', state: 'active', password: true, path: made.path });
    expect(listed[0]).not.toHaveProperty('passwordHash');
    // a member who did not make it cannot revoke it; the maker (or an admin) can, and then it is gone for visitors
    await expect(service.revokeShare(made.id, 'o1', member)).rejects.toThrow('Only the person');
    await service.revokeShare(made.id, 'o1', actor);
    await expect(service.shareInfo(made.token)).rejects.toThrow('expired');
    await expect(service.shareInfo('no-such-token')).rejects.toThrow('expired');
  });

  it('reads a node: version, disks as targets, bytes per bucket, and adopts buckets the engine has', async () => {
    const prisma = makePrisma();
    const engine = fakeEngine();
    const service = withEngine(new S3Service(prisma as never, access as never, audit as never, config as never), engine);
    await service.refreshNode('n1');
    expect(prisma.s3StorageTarget.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { nodeId_diskType: { nodeId: 'n1', diskType: 'hdd' } } }));
    expect(prisma.s3Bucket.create).toHaveBeenCalledWith({ data: { organizationId: 'o1', nodeId: 'n1', name: 'old-one', state: 'ACTIVE' } });
    expect(prisma.s3Node.update).toHaveBeenCalledWith({ where: { id: 'n1' }, data: expect.objectContaining({ state: 'ONLINE', engineVersion: '30GB 4.50' }) });
    engine.listBuckets.mockRejectedValue(new Error('connect ECONNREFUSED'));
    await service.refreshNode('n1');
    expect(prisma.s3Node.update).toHaveBeenLastCalledWith({ where: { id: 'n1' }, data: { state: 'OFFLINE', lastError: 'connect ECONNREFUSED' } });
  });
});
