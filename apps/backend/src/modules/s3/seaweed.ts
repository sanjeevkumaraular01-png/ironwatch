/**
 * Talking to one SeaweedFS node: the S3 API for buckets and objects, the IAM API for users, keys and policies,
 * the master and volume servers for capacity, and the filer for the bucket → disk pins. Pure helpers first,
 * the client below.
 */
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectsCommand, GetObjectCommand, HeadBucketCommand, ListBucketsCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { CreateAccessKeyCommand, CreateUserCommand, DeleteAccessKeyCommand, DeleteUserCommand, DeleteUserPolicyCommand, IAMClient, ListAccessKeysCommand, PutUserPolicyCommand } from '@aws-sdk/client-iam';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import axios from 'axios';
import type * as http from 'http';
import type { Readable } from 'stream';

export const GRANT_ACTIONS = ['Read', 'Write', 'List', 'Tagging'] as const;
export type GrantAction = (typeof GRANT_ACTIONS)[number];

export interface GrantLike {
  bucket: string;
  /** "" = the whole bucket */
  prefix: string;
  actions: string[];
}

/** S3 bucket names as AWS defines them: 3–63 chars, lowercase letters, digits and hyphens, not like an IP. */
export function isValidBucketName(name: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/.test(name) && !/^\d+\.\d+\.\d+\.\d+$/.test(name) && !name.includes('--');
}

const ACTION_MAP: Record<GrantAction, string[]> = {
  Read: ['s3:GetObject', 's3:GetObjectVersion'],
  Write: ['s3:PutObject', 's3:DeleteObject', 's3:AbortMultipartUpload', 's3:ListMultipartUploadParts'],
  List: ['s3:ListBucket', 's3:ListBucketMultipartUploads'],
  Tagging: ['s3:GetObjectTagging', 's3:PutObjectTagging'],
};

/** The IAM policy document for a key, from its grants: one statement per grant for objects, one for listing. */
export function policyFor(grants: GrantLike[]): { Version: string; Statement: Array<{ Effect: 'Allow'; Action: string[]; Resource: string[] }> } {
  const Statement: Array<{ Effect: 'Allow'; Action: string[]; Resource: string[] }> = [];
  for (const g of grants) {
    const actions = g.actions.filter((a): a is GrantAction => (GRANT_ACTIONS as readonly string[]).includes(a));
    const prefix = g.prefix.replace(/^\/+/, '');
    const objectActions = actions.filter((a) => a !== 'List').flatMap((a) => ACTION_MAP[a]);
    if (objectActions.length) Statement.push({ Effect: 'Allow', Action: objectActions, Resource: [`arn:aws:s3:::${g.bucket}/${prefix}*`] });
    if (actions.includes('List')) Statement.push({ Effect: 'Allow', Action: ACTION_MAP.List, Resource: [`arn:aws:s3:::${g.bucket}`] });
  }
  return { Version: '2012-10-17', Statement };
}

export interface DiskStatus {
  dir: string;
  diskType: string;
  allBytes: number | null;
  usedBytes: number | null;
  freeBytes: number | null;
}

/** A volume server's /status: its disks (one per -dir, tagged by -disk) and the bytes each bucket (collection) holds. */
export function parseVolumeStatus(status: unknown): { version: string | null; disks: DiskStatus[]; buckets: Map<string, { bytes: number; files: number }> } {
  const s = (status && typeof status === 'object' ? status : {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && !Number.isNaN(Number(v)) ? Number(v) : null);
  const disks = (Array.isArray(s.DiskStatuses) ? (s.DiskStatuses as Array<Record<string, unknown>>) : []).map((d) => ({
    dir: String(d.dir ?? ''),
    diskType: String(d.disk_type ?? d.DiskType ?? 'hdd').toLowerCase() || 'hdd',
    allBytes: num(d.all),
    usedBytes: num(d.used),
    freeBytes: num(d.free),
  }));
  const buckets = new Map<string, { bytes: number; files: number }>();
  for (const v of Array.isArray(s.Volumes) ? (s.Volumes as Array<Record<string, unknown>>) : []) {
    const name = typeof v.Collection === 'string' ? v.Collection : '';
    if (!name) continue;
    const cur = buckets.get(name) ?? { bytes: 0, files: 0 };
    cur.bytes += num(v.Size) ?? 0;
    cur.files += (num(v.FileCount) ?? 0) - (num(v.DeleteCount) ?? 0);
    buckets.set(name, cur);
  }
  return { version: typeof s.Version === 'string' ? s.Version : null, disks, buckets };
}

/** The data nodes (volume servers) a master knows, from /dir/status. */
export function parseMasterStatus(status: unknown): { version: string | null; dataNodes: string[] } {
  const s = (status && typeof status === 'object' ? status : {}) as Record<string, unknown>;
  const topo = (s.Topology ?? {}) as Record<string, unknown>;
  const urls: string[] = [];
  for (const dc of Array.isArray(topo.DataCenters) ? (topo.DataCenters as Array<Record<string, unknown>>) : []) {
    for (const rack of Array.isArray(dc.Racks) ? (dc.Racks as Array<Record<string, unknown>>) : []) {
      for (const n of Array.isArray(rack.DataNodes) ? (rack.DataNodes as Array<Record<string, unknown>>) : []) {
        if (typeof n.Url === 'string' && n.Url) urls.push(n.Url);
      }
    }
  }
  return { version: typeof s.Version === 'string' ? s.Version : null, dataNodes: urls };
}

export interface FilerLocation {
  locationPrefix: string;
  diskType?: string;
  [k: string]: unknown;
}

/** filer.conf with one bucket pinned to a disk type (added or replaced), everything else kept. */
export function pinBucket(conf: unknown, bucket: string, diskType: string | null): { version: number; locations: FilerLocation[] } {
  const c = (conf && typeof conf === 'object' ? conf : {}) as Record<string, unknown>;
  const prefix = `/buckets/${bucket}/`;
  const locations = (Array.isArray(c.locations) ? (c.locations as FilerLocation[]) : []).filter((l) => l.locationPrefix !== prefix);
  if (diskType) locations.push({ locationPrefix: prefix, diskType });
  return { version: typeof c.version === 'number' ? c.version : 2, locations };
}

export interface NodeAccess {
  s3Url: string;
  iamUrl: string | null;
  filerUrl: string;
  masterUrl: string | null;
  accessKey: string;
  secretKey: string;
}

/** Every object under a prefix of any S3-compatible bucket, with size and modification time (pages of 1000). */
export async function listAllObjects(client: S3Client, bucket: string, prefix: string): Promise<Array<{ key: string; size: number; lastModified: Date | null }>> {
  const out: Array<{ key: string; size: number; lastModified: Date | null }> = [];
  let token: string | undefined;
  do {
    const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token, MaxKeys: 1000 }));
    for (const o of page.Contents ?? []) if (o.Key && !o.Key.endsWith('/')) out.push({ key: o.Key, size: o.Size ?? 0, lastModified: o.LastModified ?? null });
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return out;
}

/** How to reach the node: through a DC agent's tunnel (plain HTTP sockets relayed to the agent's machine) */
export interface EngineTransport {
  httpAgent: http.Agent;
}

export interface ObjectListing {
  folders: string[];
  files: Array<{ key: string; size: number; lastModified: Date | null; etag: string | null }>;
  nextToken: string | null;
}

/** One node's clients. Nothing here touches the database. */
export class SeaweedEngine {
  readonly s3: S3Client;
  private iam: IAMClient | null;
  private readonly http;

  constructor(readonly node: NodeAccess, transport?: EngineTransport) {
    const credentials = { accessKeyId: node.accessKey, secretAccessKey: node.secretKey };
    const requestHandler = transport ? new NodeHttpHandler({ httpAgent: transport.httpAgent, connectionTimeout: 10_000, requestTimeout: 120_000 }) : undefined;
    this.s3 = new S3Client({ endpoint: node.s3Url, region: 'us-east-1', credentials, forcePathStyle: true, ...(requestHandler && { requestHandler }) });
    this.iam = node.iamUrl ? new IAMClient({ endpoint: node.iamUrl, region: 'us-east-1', credentials, ...(requestHandler && { requestHandler }) }) : null;
    this.http = axios.create({ timeout: 15_000, validateStatus: () => true, proxy: false, ...(transport && { httpAgent: transport.httpAgent }) });
  }

  // ── Buckets and objects ────────────────────────────────────────────────────

  async listBuckets(): Promise<string[]> {
    const r = await this.s3.send(new ListBucketsCommand({}));
    return (r.Buckets ?? []).map((b) => b.Name ?? '').filter(Boolean);
  }

  async createBucket(name: string) {
    await this.s3.send(new CreateBucketCommand({ Bucket: name }));
  }

  async bucketExists(name: string) {
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: name }));
      return true;
    } catch {
      return false;
    }
  }

  /** Deletes a bucket; with `force` every object first (in pages of 1000). */
  async deleteBucket(name: string, force: boolean): Promise<{ deletedObjects: number }> {
    let deletedObjects = 0;
    if (force) {
      let token: string | undefined;
      do {
        const page = await this.s3.send(new ListObjectsV2Command({ Bucket: name, ContinuationToken: token, MaxKeys: 1000 }));
        const keys = (page.Contents ?? []).map((o) => ({ Key: o.Key! }));
        if (keys.length) {
          await this.s3.send(new DeleteObjectsCommand({ Bucket: name, Delete: { Objects: keys, Quiet: true } }));
          deletedObjects += keys.length;
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
    }
    await this.s3.send(new DeleteBucketCommand({ Bucket: name }));
    return { deletedObjects };
  }

  async listObjects(bucket: string, prefix: string, token?: string, max = 200): Promise<ObjectListing> {
    const r = await this.s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, Delimiter: '/', ContinuationToken: token, MaxKeys: max }));
    return {
      folders: (r.CommonPrefixes ?? []).map((p) => p.Prefix ?? '').filter(Boolean),
      files: (r.Contents ?? [])
        .filter((o) => o.Key && o.Key !== prefix)
        .map((o) => ({ key: o.Key!, size: o.Size ?? 0, lastModified: o.LastModified ?? null, etag: o.ETag ?? null })),
      nextToken: r.IsTruncated ? r.NextContinuationToken ?? null : null,
    };
  }

  async putObject(bucket: string, key: string, body: Readable | Buffer | string, contentType?: string, contentLength?: number) {
    if (Buffer.isBuffer(body) || typeof body === 'string') {
      await this.s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }));
      return;
    }
    // Streams go up in parts (multipart), so a large file never sits in memory
    const upload = new Upload({ client: this.s3, params: { Bucket: bucket, Key: key, Body: body, ContentType: contentType, ContentLength: contentLength }, partSize: 16 * 1024 * 1024, queueSize: 2 });
    await upload.done();
  }

  async getObject(bucket: string, key: string): Promise<{ body: Readable; contentType: string | null; contentLength: number | null; lastModified: Date | null }> {
    const r = await this.s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return { body: r.Body as Readable, contentType: r.ContentType ?? null, contentLength: r.ContentLength ?? null, lastModified: r.LastModified ?? null };
  }

  /** Streams an object into another S3 (a backup destination). */
  async putObjectTo(client: S3Client, bucket: string, key: string, body: Readable, contentType?: string, contentLength?: number) {
    const upload = new Upload({ client, params: { Bucket: bucket, Key: key, Body: body, ContentType: contentType, ContentLength: contentLength }, partSize: 16 * 1024 * 1024, queueSize: 2 });
    await upload.done();
  }

  /** An object from another S3 (a backup destination), as a stream. */
  async getObjectFrom(client: S3Client, bucket: string, key: string): Promise<{ body: Readable; contentType: string | null; contentLength: number | null }> {
    const r = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return { body: r.Body as Readable, contentType: r.ContentType ?? null, contentLength: r.ContentLength ?? null };
  }

  async deleteObjects(bucket: string, keys: string[]) {
    for (let i = 0; i < keys.length; i += 1000) {
      await this.s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true } }));
    }
  }

  /** Everything under a prefix (for deleting a folder). */
  async keysUnder(bucket: string, prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const page = await this.s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token, MaxKeys: 1000 }));
      for (const o of page.Contents ?? []) if (o.Key) keys.push(o.Key);
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return keys;
  }

  /**
   * A URL any HTTP client can download the object from for `seconds`, signed with the admin key and addressed to
   * the node's public endpoint (what S3 clients use), not the address IronWatch uses internally.
   */
  async presignGet(publicEndpoint: string, bucket: string, key: string, seconds: number, fileName?: string): Promise<string> {
    // Signed for the public endpoint; nothing is sent, so no transport is needed
    const client = new S3Client({ endpoint: publicEndpoint, region: 'us-east-1', credentials: { accessKeyId: this.node.accessKey, secretAccessKey: this.node.secretKey }, forcePathStyle: true });
    return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key, ...(fileName && { ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}` }) }), { expiresIn: Math.min(Math.max(seconds, 60), 7 * 86_400) });
  }

  // ── IAM: users, keys, policies ─────────────────────────────────────────────

  private needIam(): IAMClient {
    if (!this.iam) throw new Error('This node has no IAM address: access keys need the engine started with -iam');
    return this.iam;
  }

  async createUserWithKey(userName: string): Promise<{ accessKey: string; secretKey: string }> {
    const iam = this.needIam();
    await iam.send(new CreateUserCommand({ UserName: userName }));
    const r = await iam.send(new CreateAccessKeyCommand({ UserName: userName }));
    if (!r.AccessKey?.AccessKeyId || !r.AccessKey.SecretAccessKey) throw new Error('The engine returned no access key');
    return { accessKey: r.AccessKey.AccessKeyId, secretKey: r.AccessKey.SecretAccessKey };
  }

  async putUserPolicy(userName: string, policyName: string, grants: GrantLike[]) {
    await this.needIam().send(new PutUserPolicyCommand({ UserName: userName, PolicyName: policyName, PolicyDocument: JSON.stringify(policyFor(grants)) }));
  }

  /** Removes the user's keys, policy and the user; a user that is already gone is fine. */
  async deleteUser(userName: string, policyName: string) {
    const iam = this.needIam();
    try {
      const keys = await iam.send(new ListAccessKeysCommand({ UserName: userName }));
      for (const k of keys.AccessKeyMetadata ?? []) if (k.AccessKeyId) await iam.send(new DeleteAccessKeyCommand({ UserName: userName, AccessKeyId: k.AccessKeyId }));
      await iam.send(new DeleteUserPolicyCommand({ UserName: userName, PolicyName: policyName })).catch(() => undefined);
      await iam.send(new DeleteUserCommand({ UserName: userName }));
    } catch (err) {
      if ((err as { name?: string }).name === 'NoSuchEntityException' || (err as { name?: string }).name === 'NoSuchEntity') return;
      throw err;
    }
  }

  // ── Master, volume servers, filer ──────────────────────────────────────────

  async masterStatus() {
    if (!this.node.masterUrl) return { version: null, dataNodes: [] as string[] };
    const r = await this.http.get(`${this.node.masterUrl.replace(/\/+$/, '')}/dir/status`);
    if (r.status !== 200) throw new Error(`master answered HTTP ${r.status}`);
    return parseMasterStatus(r.data);
  }

  async volumeStatus(dataNodeUrl: string) {
    const r = await this.http.get(`http://${dataNodeUrl.replace(/^https?:\/\//, '')}/status`);
    if (r.status !== 200) throw new Error(`volume server ${dataNodeUrl} answered HTTP ${r.status}`);
    return parseVolumeStatus(r.data);
  }

  async filerConf(): Promise<unknown> {
    const r = await this.http.get(`${this.node.filerUrl.replace(/\/+$/, '')}/etc/seaweedfs/filer.conf`);
    return r.status === 200 && r.data && typeof r.data === 'object' ? r.data : {};
  }

  /** Pins a bucket to a disk type (or unpins it with null) by rewriting filer.conf; the engine picks it up at once. */
  async pinBucket(bucket: string, diskType: string | null) {
    const next = pinBucket(await this.filerConf(), bucket, diskType);
    const r = await this.http.put(`${this.node.filerUrl.replace(/\/+$/, '')}/etc/seaweedfs/filer.conf`, JSON.stringify(next, null, 2), { headers: { 'Content-Type': 'application/json' } });
    if (r.status !== 200 && r.status !== 201) throw new Error(`filer refused filer.conf: HTTP ${r.status}`);
  }
}
