import { isValidBucketName, parseMasterStatus, parseVolumeStatus, pinBucket, policyFor } from './seaweed';

describe('SeaweedFS helpers', () => {
  it('accepts S3 bucket names and refuses the rest', () => {
    for (const ok of ['assets', 'company-docs', 'a1b', 'x'.repeat(63)]) expect(isValidBucketName(ok)).toBe(true);
    for (const bad of ['ab', 'Company', 'my_bucket', '-assets', 'assets-', 'a--b', '10.12.14.1', 'x'.repeat(64), 'with space']) expect(isValidBucketName(bad)).toBe(false);
  });

  it('turns grants into an IAM policy: objects under the prefix, listing on the bucket', () => {
    const p = policyFor([
      { bucket: 'reports', prefix: '2026/', actions: ['Read', 'List'] },
      { bucket: 'backups', prefix: '', actions: ['Read', 'Write', 'Tagging', 'Bogus'] },
    ]);
    expect(p.Version).toBe('2012-10-17');
    expect(p.Statement).toEqual([
      { Effect: 'Allow', Action: ['s3:GetObject', 's3:GetObjectVersion'], Resource: ['arn:aws:s3:::reports/2026/*'] },
      { Effect: 'Allow', Action: ['s3:ListBucket', 's3:ListBucketMultipartUploads'], Resource: ['arn:aws:s3:::reports'] },
      {
        Effect: 'Allow',
        Action: ['s3:GetObject', 's3:GetObjectVersion', 's3:PutObject', 's3:DeleteObject', 's3:AbortMultipartUpload', 's3:ListMultipartUploadParts', 's3:GetObjectTagging', 's3:PutObjectTagging'],
        Resource: ['arn:aws:s3:::backups/*'],
      },
    ]);
    expect(policyFor([{ bucket: 'x', prefix: '/lead/', actions: ['Read'] }]).Statement[0].Resource).toEqual(['arn:aws:s3:::x/lead/*']);
  });

  it('reads a volume server status: disks by tag and bytes per bucket', () => {
    const s = parseVolumeStatus({
      Version: '30GB 4.50',
      DiskStatuses: [
        { dir: '/data/a', all: 400_000_000_000, used: 250_000_000_000, free: 150_000_000_000, disk_type: 'hdd' },
        { dir: '/data/b', all: 100_000_000_000, used: 10_000_000_000, free: 90_000_000_000, disk_type: 'ssd' },
      ],
      Volumes: [
        { Id: 1, Collection: 'on-hdd', Size: 3_000_000, FileCount: 2, DeleteCount: 0 },
        { Id: 2, Collection: 'on-hdd', Size: 1_000_000, FileCount: 1, DeleteCount: 1 },
        { Id: 3, Collection: 'on-ssd', Size: 500, FileCount: 1 },
        { Id: 4, Collection: '', Size: 99 },
      ],
    });
    expect(s.version).toBe('30GB 4.50');
    expect(s.disks).toEqual([
      { dir: '/data/a', diskType: 'hdd', allBytes: 400_000_000_000, usedBytes: 250_000_000_000, freeBytes: 150_000_000_000 },
      { dir: '/data/b', diskType: 'ssd', allBytes: 100_000_000_000, usedBytes: 10_000_000_000, freeBytes: 90_000_000_000 },
    ]);
    expect(s.buckets.get('on-hdd')).toEqual({ bytes: 4_000_000, files: 2 });
    expect(s.buckets.get('on-ssd')).toEqual({ bytes: 500, files: 1 });
    expect(s.buckets.has('')).toBe(false);
    expect(parseVolumeStatus(null)).toEqual({ version: null, disks: [], buckets: new Map() });
  });

  it('reads the data nodes from the master status', () => {
    const m = parseMasterStatus({ Version: '30GB 4.50', Topology: { DataCenters: [{ Racks: [{ DataNodes: [{ Url: 's3-lab:18080' }, { Url: 's3-lab:18081' }] }] }] } });
    expect(m).toEqual({ version: '30GB 4.50', dataNodes: ['s3-lab:18080', 's3-lab:18081'] });
  });

  it('pins a bucket to a disk in filer.conf and keeps the other entries', () => {
    const conf = { version: 2, locations: [{ locationPrefix: '/buckets/old/', diskType: 'hdd', volumeGrowthCount: 0 }] };
    const pinned = pinBucket(conf, 'fast', 'ssd');
    expect(pinned.locations).toEqual([{ locationPrefix: '/buckets/old/', diskType: 'hdd', volumeGrowthCount: 0 }, { locationPrefix: '/buckets/fast/', diskType: 'ssd' }]);
    const moved = pinBucket(pinned, 'fast', 'hdd');
    expect(moved.locations.filter((l) => l.locationPrefix === '/buckets/fast/')).toEqual([{ locationPrefix: '/buckets/fast/', diskType: 'hdd' }]);
    expect(pinBucket(moved, 'fast', null).locations).toEqual([{ locationPrefix: '/buckets/old/', diskType: 'hdd', volumeGrowthCount: 0 }]);
    expect(pinBucket(undefined, 'x', 'ssd')).toEqual({ version: 2, locations: [{ locationPrefix: '/buckets/x/', diskType: 'ssd' }] });
  });
});
