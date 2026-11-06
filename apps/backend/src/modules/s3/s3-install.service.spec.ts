import { S3InstallService } from './s3-install.service';
import { ENGINE_RELEASE } from './s3-install';

const KEY = 'd'.repeat(64);
const GB = 1024 ** 3;

/** Installing the engine on a VPS through its agent, with the agent and the engine faked. */
describe('S3 install through the DC agent', () => {
  const preflight = {
    agent: { version: '1.4.0', uid: 1000, hostname: 'vps-lab', arch: 'x64', platform: 'linux', kernel: '6.8', node: 'v22', storageDir: '/var/lib/ironwatch-storage' },
    os: { name: 'Ubuntu 24.04', id: 'ubuntu', version: '24.04' },
    cpus: 8,
    memMB: 16000,
    supervisor: 'agent',
    clockSynced: null,
    ports: { '8333': true, '8111': true, '8888': true, '9333': true, '18080': true },
    mounts: [{ path: '/var/lib/ironwatch-storage', device: '/dev/sda2', fstype: 'ext4', uuid: 'u', rota: false, totalBytes: 400 * GB, freeBytes: 120 * GB, writable: true }],
    installed: null,
  };
  const make = (opts: { installFails?: string; engineFails?: boolean } = {}) => {
    const nodes = new Map<string, Record<string, unknown>>();
    const prisma = {
      agent: { findFirst: jest.fn(async () => ({ id: 'a1', name: 'VPS agent', hostname: 'vps-lab', remoteIp: '10.12.12.250', version: '1.4.0' })) },
      s3Node: {
        findFirst: jest.fn(async () => null),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const n = { id: 'n1', ...data };
          nodes.set('n1', n);
          return n;
        }),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          nodes.set(where.id, { ...nodes.get(where.id), ...data });
          return nodes.get(where.id);
        }),
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => nodes.get(where.id) ?? null),
        findUniqueOrThrow: jest.fn(async ({ where }: { where: { id: string } }) => nodes.get(where.id)!),
      },
    };
    const sent: string[] = [];
    const tunnel = {
      isOnline: () => true,
      agentStorage: () => true,
      httpAgentFor: () => ({ tunnel: true }),
      storageRequest: jest.fn(async (_agent: string, op: string, args: Record<string, unknown>, _t: number, onProgress?: (s: string, m: string) => void) => {
        sent.push(op);
        if (op === 'preflight') return preflight;
        if (op === 'install') {
          if (opts.installFails) throw new Error(opts.installFails);
          onProgress?.('download', `SeaweedFS ${args.version}`);
          onProgress?.('service', 'engine as a child of the agent');
          return { version: args.version, supervisor: 'agent', dataDirs: args.dataDirs };
        }
        return {};
      }),
    };
    const stored = new Map<string, Buffer>();
    const engine = {
      listBuckets: jest.fn(async () => {
        if (opts.engineFails) throw new Error('ECONNREFUSED');
        return [];
      }),
      createBucket: jest.fn(async () => undefined),
      putObject: jest.fn(async (_b: string, k: string, body: Buffer) => void stored.set(k, body)),
      getObject: jest.fn(async (_b: string, k: string) => ({ body: (async function* () { yield stored.get(k)!; })(), contentType: 'text/plain', contentLength: 1, lastModified: null })),
      deleteBucket: jest.fn(async () => ({ deletedObjects: 1 })),
    };
    const s3 = { refreshNode: jest.fn(async () => undefined) };
    const audit = { log: jest.fn(async () => undefined) };
    const notifications = { notifyOrganization: jest.fn(async () => 1) };
    const service = new S3InstallService(prisma as never, tunnel as never, audit as never, notifications as never, s3 as never, { get: () => KEY } as never);
    service.engineFactory = () => engine as never;
    return { service, prisma, tunnel, engine, nodes, sent, s3, notifications };
  };
  const admin = { sub: 'u1', orgRole: 'OWNER' };

  it('answers the preflight with blockers and warnings', async () => {
    const { service } = make();
    const r = await service.preflight('o1', 'a1', admin);
    expect(r.blockers).toEqual([]);
    expect(r.warnings).toEqual(['No systemd available to the agent (not root, or a container): the engine will run as a child of the agent and restarts with it']);
    expect(r.release).toEqual(ENGINE_RELEASE);
    await expect(service.preflight('o1', 'a1', { sub: 'm', orgRole: 'MEMBER' })).rejects.toThrow('Only an owner or administrator');
  });

  it('installs: the agent gets the pinned release and a fresh identity, the smoke test runs through the tunnel, the node is READY', async () => {
    const { service, nodes, sent, engine, s3, tunnel } = make();
    await expect(service.install('o1', { agentId: 'a1', name: 'Lab VPS', dataDirs: [{ path: '/nowhere', diskType: 'ssd' }] }, admin)).rejects.toThrow('not a mounted filesystem');
    const r = await service.install('o1', { agentId: 'a1', name: 'Lab VPS', dataDirs: [{ path: '/var/lib/ironwatch-storage', diskType: 'ssd' }] }, admin);
    expect(r.nodeId).toBe('n1');
    await service.running;
    const n = nodes.get('n1')!;
    expect(n).toMatchObject({ installState: 'READY', state: 'ONLINE', engineVersion: '4.50', s3Url: 'http://127.0.0.1:8333', iamUrl: 'http://127.0.0.1:8111', agentId: 'a1' });
    expect(sent).toEqual(['preflight', 'preflight', 'install']); // the refused call checked the machine too
    const installArgs = tunnel.storageRequest.mock.calls[2][2] as { version: string; url: string; sha256: string; s3Config: string; dataDirs: unknown[] };
    expect(installArgs).toMatchObject({ version: '4.50', url: ENGINE_RELEASE.url, sha256: ENGINE_RELEASE.sha256 });
    const cfg = JSON.parse(installArgs.s3Config) as { identities: Array<{ credentials: Array<{ accessKey: string; secretKey: string }> }> };
    expect(cfg.identities[0].credentials[0].accessKey).toBe(n.adminAccessKey);
    expect(n.adminSecretKey).not.toBe(cfg.identities[0].credentials[0].secretKey); // stored encrypted
    expect(engine.createBucket).toHaveBeenCalledWith(expect.stringMatching(/^ironwatch-smoke-/));
    expect(engine.deleteBucket).toHaveBeenCalled();
    expect(s3.refreshNode).toHaveBeenCalledWith('n1');
    const steps = (n.installLog as Array<{ step: string }>).map((l) => l.step);
    expect(steps).toEqual(['download', 'service', 'engine', 'connect', 'smoke', 'done']); // every line kept, in order
  });

  it('marks the node FAILED and tells people when the agent cannot install or the engine never answers', async () => {
    const a = make({ installFails: 'sha256 mismatch' });
    await a.service.install('o1', { agentId: 'a1', name: 'x', dataDirs: [{ path: '/var/lib/ironwatch-storage', diskType: 'ssd' }] }, admin);
    await a.service.running;
    expect(a.nodes.get('n1')).toMatchObject({ installState: 'FAILED', state: 'OFFLINE', lastError: 'sha256 mismatch' });
    expect(a.notifications.notifyOrganization).toHaveBeenCalledWith('o1', expect.objectContaining({ title: 'Storage node install on x failed' }));

    const b = make({ engineFails: true });
    b.service.connectAttempts = 3;
    b.service.connectDelayMs = 5;
    await b.service.install('o1', { agentId: 'a1', name: 'y', dataDirs: [{ path: '/var/lib/ironwatch-storage', diskType: 'ssd' }] }, admin);
    await b.service.running;
    expect(b.nodes.get('n1')).toMatchObject({ installState: 'FAILED' });
    expect(String(b.nodes.get('n1')!.lastError)).toMatch(/does not answer through the agent: ECONNREFUSED/);
  });
});
