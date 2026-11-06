import { dataDirProblems, ENGINE_RELEASE, preflightBlockers, preflightProblems, s3ConfigFor, suggestedTag, type Mount, type Preflight } from './s3-install';

describe('Installing the engine through the DC agent', () => {
  const GB = 1024 ** 3;
  const mounts: Mount[] = [
    { path: '/', device: '/dev/sda2', fstype: 'ext4', uuid: 'aaaa', rota: false, totalBytes: 400 * GB, freeBytes: 120 * GB, writable: true },
    { path: '/mnt/hdd1', device: '/dev/sdb1', fstype: 'xfs', uuid: 'bbbb', rota: true, freeBytes: 7000 * GB, totalBytes: 8000 * GB, writable: true },
    { path: '/mnt/nvme0', device: '/dev/nvme0n1p1', fstype: 'ext4', uuid: 'cccc', rota: false, freeBytes: 1 * GB, totalBytes: 2 * GB, writable: true },
    { path: '/mnt/ro', device: '/dev/sdc1', fstype: 'ext4', uuid: null, rota: true, freeBytes: 50 * GB, totalBytes: 60 * GB, writable: false },
  ];
  const preflight = (over: Partial<Preflight> = {}): Preflight => ({
    agent: { version: '1.4.0', uid: 0, hostname: 'vps-1', arch: 'x64', platform: 'linux', kernel: '6.8', node: 'v22', storageDir: '/var/lib/ironwatch-storage' },
    os: { name: 'Ubuntu 24.04.5 LTS', id: 'ubuntu', version: '24.04' },
    cpus: 8,
    memMB: 16000,
    supervisor: 'systemd',
    clockSynced: true,
    ports: { '8333': true, '8111': true, '8888': true, '9333': true, '18080': true },
    mounts,
    installed: null,
    ...over,
  });

  it('pins one release with its checksum', () => {
    expect(ENGINE_RELEASE).toMatchObject({ version: '4.50', arch: 'x64' });
    expect(ENGINE_RELEASE.url).toMatch(/^https:\/\/github\.com\/seaweedfs\/seaweedfs\/releases\/download\/4\.50\//);
    expect(ENGINE_RELEASE.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('passes a healthy VPS and names what stops or only warns', () => {
    expect(preflightProblems(preflight())).toEqual([]);
    expect(preflightBlockers(preflight({ agent: { ...preflight().agent, arch: 'arm64' } }))).toEqual(['The engine release is built for x86-64; this machine is arm64']);
    expect(preflightBlockers(preflight({ memMB: 512 }))).toEqual(['At least 1024 MB of memory is needed; this machine has 512 MB']);
    expect(preflightBlockers(preflight({ ports: { '8333': false, '8111': true } }))).toEqual(['Port 8333 already in use on 127.0.0.1']);
    // ports busy because our own engine is already there: an update, not a blocker
    expect(preflightBlockers(preflight({ ports: { '8333': false }, installed: { version: '4.50', dataDirs: [], running: true } }))).toEqual([]);
    const warnings = preflightProblems(preflight({ supervisor: 'agent', clockSynced: false }));
    expect(warnings).toHaveLength(2);
    expect(preflightBlockers(preflight({ supervisor: 'agent', clockSynced: false }))).toEqual([]);
    expect(preflightBlockers(preflight({ mounts: [{ ...mounts[3] }] }))).toEqual(['No writable filesystem with at least 2 GB free']);
  });

  it('accepts only mounted, writable, roomy directories with distinct tags', () => {
    expect(dataDirProblems(mounts, [{ path: '/mnt/hdd1', diskType: 'hdd' }, { path: '/', diskType: 'ssd' }])).toEqual([]);
    expect(dataDirProblems(mounts, [])).toEqual(['Choose at least one directory']);
    expect(dataDirProblems(mounts, [{ path: '/data', diskType: 'hdd' }])).toEqual(['/data is not a mounted filesystem on that machine']);
    expect(dataDirProblems(mounts, [{ path: '/mnt/ro', diskType: 'hdd' }])).toEqual(['/mnt/ro is not writable by the agent']);
    expect(dataDirProblems(mounts, [{ path: '/mnt/nvme0', diskType: 'nvme' }])).toEqual(['/mnt/nvme0 has less than 2 GB free']);
    expect(dataDirProblems(mounts, [{ path: '/mnt/hdd1', diskType: 'hdd' }, { path: '/', diskType: 'hdd' }])).toEqual(['Tag "hdd" used twice: every directory needs its own tag, it is what a bucket is pinned to']);
    expect(dataDirProblems(mounts, [{ path: '/mnt/hdd1', diskType: 'Fast Disk' }])[0]).toMatch(/not a disk tag/);
    expect(dataDirProblems(mounts, [{ path: '/', diskType: 'a' }, { path: '/', diskType: 'b' }])).toEqual(['/ chosen twice']);
  });

  it('suggests a tag from what the disk is', () => {
    expect(suggestedTag(mounts[0])).toBe('ssd');
    expect(suggestedTag(mounts[1])).toBe('hdd');
    expect(suggestedTag(mounts[2])).toBe('nvme');
    expect(suggestedTag({ ...mounts[1], device: 'nas:/export', fstype: 'nfs4', rota: null })).toBe('nfs');
    expect(suggestedTag({ ...mounts[1], rota: null })).toBe('disk');
  });

  it('writes the engine identity file with the admin key only', () => {
    const cfg = JSON.parse(s3ConfigFor('AK', 'SK')) as { identities: Array<{ name: string; credentials: Array<{ accessKey: string; secretKey: string }>; actions: string[] }> };
    expect(cfg.identities).toHaveLength(1);
    expect(cfg.identities[0]).toMatchObject({ name: 'ironwatch', credentials: [{ accessKey: 'AK', secretKey: 'SK' }] });
    expect(cfg.identities[0].actions).toContain('Admin');
  });
});
