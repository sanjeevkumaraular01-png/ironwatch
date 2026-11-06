import { endpointProblem, keyProblem, nodeNotices, planCopy, withoutPrefix, withPrefix } from './s3-ops';

describe('S3 backups: what to copy', () => {
  const d = (s: string) => new Date(s);
  it('copies what the destination lacks or holds older or in another size, never deletes', () => {
    const plan = planCopy(
      [
        { key: 'a.bin', size: 10, lastModified: d('2026-11-01') },
        { key: 'b.bin', size: 20, lastModified: d('2026-11-05') },
        { key: 'c.bin', size: 30, lastModified: d('2026-11-01') },
        { key: 'd.bin', size: 40, lastModified: null },
      ],
      [
        { key: 'a.bin', size: 10, lastModified: d('2026-11-02') }, // same size, newer copy: skip
        { key: 'b.bin', size: 20, lastModified: d('2026-11-01') }, // older copy: copy again
        { key: 'c.bin', size: 31, lastModified: d('2026-11-02') }, // other size: copy
        { key: 'zzz.bin', size: 1, lastModified: null }, // only at the destination: left alone
      ],
    );
    expect(plan.copy.map((o) => o.key)).toEqual(['b.bin', 'c.bin', 'd.bin']);
    expect(plan.skipped).toBe(1);
    // a restore ignores times: the backup copy is always the later one
    const restore = planCopy([{ key: 'a.bin', size: 10, lastModified: d('2026-11-09') }, { key: 'n.bin', size: 1, lastModified: null }], [{ key: 'a.bin', size: 10, lastModified: d('2026-11-01') }], true);
    expect(restore.copy.map((o) => o.key)).toEqual(['n.bin']);
  });

  it('puts the destination prefix in front and takes it off again', () => {
    expect(withPrefix('', 'x/y.bin')).toBe('x/y.bin');
    expect(withPrefix('backups/docs', 'x/y.bin')).toBe('backups/docs/x/y.bin');
    expect(withPrefix('backups/docs/', 'x/y.bin')).toBe('backups/docs/x/y.bin');
    expect(withoutPrefix('backups/docs', 'backups/docs/x/y.bin')).toBe('x/y.bin');
    expect(withoutPrefix('backups/docs', 'other/x.bin')).toBeNull();
    expect(withoutPrefix('', 'x.bin')).toBe('x.bin');
  });
});

describe('S3 node notices', () => {
  const node = (over: Partial<Parameters<typeof nodeNotices>[0]> = {}) => ({
    name: 'Lab',
    state: 'ONLINE',
    lastError: null,
    probeState: 'OK',
    probeError: null,
    targets: [{ name: 'SSD', diskType: 'ssd', capacityBytes: 1000, usedBytes: 100 }],
    ...over,
  });

  it('says once when a node goes away and once when it is back', () => {
    const down = nodeNotices(node({ state: 'OFFLINE', lastError: 'connect ECONNREFUSED' }), {});
    expect(down.notices).toEqual([expect.objectContaining({ code: 'offline', severity: 'CRITICAL', title: 'Storage node Lab is not answering' })]);
    expect(down.announced).toEqual({ offline: 'offline' });
    const still = nodeNotices(node({ state: 'OFFLINE', lastError: 'connect ECONNREFUSED' }), down.announced);
    expect(still.notices).toEqual([]);
    const back = nodeNotices(node(), still.announced);
    expect(back.notices).toEqual([expect.objectContaining({ code: 'offline', severity: 'INFO', title: 'Storage node Lab is back' })]);
    expect(back.announced).toEqual({});
  });

  it('warns at 85 % and again at 95 % of a disk, then clears', () => {
    const warn = nodeNotices(node({ targets: [{ name: 'SSD', diskType: 'ssd', capacityBytes: 1000, usedBytes: 860 }] }), {});
    expect(warn.notices).toEqual([expect.objectContaining({ code: 'disk:ssd', severity: 'WARNING', title: 'SSD disk on Lab is 86% full' })]);
    const crit = nodeNotices(node({ targets: [{ name: 'SSD', diskType: 'ssd', capacityBytes: 1000, usedBytes: 960 }] }), warn.announced);
    expect(crit.notices).toEqual([expect.objectContaining({ code: 'disk:ssd', severity: 'CRITICAL' })]);
    expect(nodeNotices(node({ targets: [{ name: 'SSD', diskType: 'ssd', capacityBytes: 1000, usedBytes: 970 }] }), crit.announced).notices).toEqual([]);
    const ok = nodeNotices(node(), crit.announced);
    expect(ok.notices).toEqual([expect.objectContaining({ code: 'disk:ssd', severity: 'INFO' })]);
    expect(ok.announced).toEqual({});
  });

  it('reports a failed S3 check only while the node itself answers', () => {
    const fail = nodeNotices(node({ probeState: 'FAIL', probeError: 'InvalidAccessKeyId' }), {});
    expect(fail.notices).toEqual([expect.objectContaining({ code: 'probe', severity: 'CRITICAL' })]);
    const offline = nodeNotices(node({ state: 'OFFLINE', probeState: 'FAIL' }), fail.announced);
    expect(offline.notices.map((n) => n.code).sort()).toEqual(['offline', 'probe']); // offline appears, probe clears (no double alarm)
  });
});

describe('S3 input guards', () => {
  it('refuses object keys that could walk out of a bucket or carry control characters', () => {
    expect(keyProblem('reports/2026/q1.pdf')).toBeNull();
    expect(keyProblem('a b/ü.txt')).toBeNull();
    expect(keyProblem('')).toBe('is empty');
    expect(keyProblem('', { allowEmpty: true })).toBeNull();
    expect(keyProblem('../etc/passwd')).toMatch(/path segment/);
    expect(keyProblem('a/../b')).toMatch(/path segment/);
    expect(keyProblem('a/./b')).toMatch(/path segment/);
    expect(keyProblem('a..b/c')).toBeNull(); // dots inside a name are fine
    expect(keyProblem('a\\b')).toMatch(/backslash/);
    expect(keyProblem('a\u0000b')).toMatch(/control/);
    expect(keyProblem('x'.repeat(1025))).toMatch(/1024/);
  });

  it('lets IronWatch connect only to http(s) endpoints that are not itself or a metadata address', () => {
    expect(endpointProblem('http://s3-lab:8333')).toBeNull();
    expect(endpointProblem('https://s3.eu-central-003.backblazeb2.com')).toBeNull();
    expect(endpointProblem('http://10.12.12.250:8333')).toBeNull();
    expect(endpointProblem('s3-lab:8333')).toMatch(/not a URL|http/);
    expect(endpointProblem('ftp://x')).toMatch(/http/);
    expect(endpointProblem('http://user:pw@host')).toMatch(/user name/);
    expect(endpointProblem('http://127.0.0.1:8333')).toMatch(/loopback/);
    expect(endpointProblem('http://localhost:8333')).toMatch(/loopback/);
    expect(endpointProblem('http://169.254.169.254/latest/meta-data')).toMatch(/metadata/);
    expect(endpointProblem('http://metadata.google.internal')).toMatch(/metadata/);
  });
});
