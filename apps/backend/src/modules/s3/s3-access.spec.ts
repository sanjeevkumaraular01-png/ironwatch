import { allowed, bucketActions, canListFiles, canOpen, isS3Admin, visibleFolders } from './s3-access';

describe('S3 Workspace access for portal users', () => {
  const grants = [
    { bucketId: 'b1', prefix: 'reports/2026/', actions: ['Read', 'List'] },
    { bucketId: 'b1', prefix: 'uploads/', actions: ['Write', 'List'] },
    { bucketId: 'b2', prefix: '', actions: ['Read', 'Write', 'List'] },
    { bucketId: 'b3', prefix: 'old/', actions: ['Read'], expiresAt: new Date('2026-01-01') },
  ];

  it('owners, admins and super admins manage everything', () => {
    expect(isS3Admin({ sub: 'u', orgRole: 'OWNER' })).toBe(true);
    expect(isS3Admin({ sub: 'u', orgRole: 'ADMIN' })).toBe(true);
    expect(isS3Admin({ sub: 'u', orgRole: 'MEMBER', isSuperAdmin: true })).toBe(true);
    expect(isS3Admin({ sub: 'u', orgRole: 'MEMBER' })).toBe(false);
    expect(isS3Admin({ sub: 'u', orgRole: 'VIEWER' })).toBe(false);
  });

  it('allows an action only under a granted prefix that carries it', () => {
    expect(allowed(grants, 'b1', 'reports/2026/q1.pdf', 'Read')).toBe(true);
    expect(allowed(grants, 'b1', 'reports/2025/q1.pdf', 'Read')).toBe(false);
    expect(allowed(grants, 'b1', 'reports/2026/q1.pdf', 'Write')).toBe(false);
    expect(allowed(grants, 'b1', 'uploads/new.bin', 'Write')).toBe(true);
    expect(allowed(grants, 'b1', '/uploads/new.bin', 'Write')).toBe(true);
    expect(allowed(grants, 'b2', 'anything/at/all', 'Write')).toBe(true);
    expect(allowed(grants, 'b9', 'x', 'Read')).toBe(false);
    // an expired grant counts for nothing
    expect(allowed(grants, 'b3', 'old/a', 'Read', new Date('2026-06-01'))).toBe(false);
    expect(allowed(grants, 'b3', 'old/a', 'Read', new Date('2025-06-01'))).toBe(true);
  });

  it('lets a person click down to a granted folder, but lists files only inside it', () => {
    expect(canOpen(grants, 'b1', '')).toBe(true);
    expect(canOpen(grants, 'b1', 'reports/')).toBe(true);
    expect(canOpen(grants, 'b1', 'reports/2026/')).toBe(true);
    expect(canOpen(grants, 'b1', 'reports/2026/march/')).toBe(true);
    expect(canOpen(grants, 'b1', 'reports/2025/')).toBe(false);
    expect(canOpen(grants, 'b1', 'secret/')).toBe(false);
    expect(canListFiles(grants, 'b1', '')).toBe(false);
    expect(canListFiles(grants, 'b1', 'reports/')).toBe(false);
    expect(canListFiles(grants, 'b1', 'reports/2026/')).toBe(true);
    expect(visibleFolders(grants, 'b1', ['reports/', 'uploads/', 'secret/'])).toEqual(['reports/', 'uploads/']);
    expect(visibleFolders(grants, 'b1', ['reports/2025/', 'reports/2026/'])).toEqual(['reports/2026/']);
  });

  it('sums up what a person may do in a bucket', () => {
    expect(bucketActions(grants, 'b1').sort()).toEqual(['List', 'Read', 'Write']);
    expect(bucketActions(grants, 'b3', new Date('2026-06-01'))).toEqual([]);
    expect(bucketActions(grants, 'b9')).toEqual([]);
  });
});
