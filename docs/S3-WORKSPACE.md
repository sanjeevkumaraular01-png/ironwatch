# S3 Workspace

Object storage managed through IronWatch: a SeaweedFS engine per storage node, buckets pinned to one disk,
a file manager, and scoped access keys that any S3 client (AWS CLI, boto3, rclone, Veeam, …) accepts.
Plan and decisions: `docs/S3-WORKSPACE-PLAN.md`. Status: M0 (engine proof), M1 (nodes, disks, buckets, keys, files), M2 (team grants), M3 (share links,
presigned URLs), M4 (operations, backups, usage) and M5 (hardening: `S3-SECURITY.md`, `S3-RUNBOOKS.md`, SBOMs under
`docs/security/`) done against the lab node.

## Engine: SeaweedFS 4.50 or newer

Pinned to **4.50+**. 3.80 stored uploads from current AWS CLI / SDK versions raw with their `aws-chunked`
framing (every downloaded object differed from what was uploaded); 4.50 passes the whole compatibility list:
PUT, GET, multipart (20 MB), user metadata, LIST with pagination, prefixes, presigned URLs, anonymous refused,
server-side copy, delete, wrong keys refused (`scratchpad` tests on 2026-11-06, 14 / 14).

Flags the engine needs for IronWatch (one `weed server` per node is enough for a single VPS):

| Flag | Why |
|---|---|
| `-dir=/data/a,/data/b -volume.disk=hdd,ssd` | one directory per disk, each with a disk tag: that tag is the storage target a bucket is pinned to |
| `-filer -filer.disk=hdd` | the filer's default disk type must be one the volume servers carry, or every write fails with "no volume server carries the disk layout" |
| `-s3 -s3.config=/etc/seaweedfs/s3.json` | the admin identity IronWatch uses (file mode 600) |
| `-iam -iam.port=8111` | the IAM API: IronWatch makes one IAM user per access key and writes its policy there |
| `-volume.max=0,0` | let volumes grow to the disk |
| `-metricsPort=0` | no Prometheus port |

What IronWatch talks to, all inside the docker network (nothing is published to the internet by the lab):

| Address | Used for |
|---|---|
| `http://<node>:8333` | S3 API: buckets, objects, the file manager |
| `http://<node>:8111` | IAM API: users, keys, policies |
| `http://<node>:8888` | filer: `/etc/seaweedfs/filer.conf` (bucket → disk pins, written by HTTP PUT) |
| `http://<node>:9333` | master `/dir/status`: volume servers; each volume server's `/status`: disks and bytes per bucket |

## Installing a node through the DC agent

S3 Workspace → **Install on a VPS**: pick an online DC agent that runs with `STORAGE_NODE=1` (agent 1.4+),
**Check machine** (preflight: OS, CPUs, memory, mounted filesystems with free space and whether the disk spins,
free engine ports, clock sync, systemd or not), choose the directories the engine stores data in (each gets a
disk tag: a bucket is pinned to a tag), name the node, **Install engine**. The agent then downloads the pinned
release (`ENGINE_RELEASE` in `s3-install.ts`: SeaweedFS 4.50, sha256 pinned), verifies it, writes the identity
IronWatch generated (kept encrypted in IronWatch, shown nowhere), starts the engine on 127.0.0.1 (systemd unit
`ironwatch-seaweed` when the agent is root on a systemd host, otherwise as a supervised child of the agent that
comes back with it), and IronWatch connects through the agent's tunnel, runs a smoke test (bucket, 1 object
written, read back and compared, deleted) and registers the node READY. Every step is on the node tile. A
second install on the same agent keeps the data and rewrites the config with a new admin key.

Blockers (install refused): not x86-64 Linux, under 1 GB RAM, engine ports already in use by something else, no
writable filesystem with 2 GB free. Warnings: no systemd for the agent, clock not synchronised.

Until the public endpoint exists, such a node is reachable only through IronWatch (file manager, backups, keys
work; presigned URLs do not).

## The lab node on the VPS

`infrastructure/s3-lab/lab-up.sh` starts the lab: container `s3-lab` on the backend's docker network (`nexusbmc_nexusbmc-network`, so the name resolves from IronWatch; the engine binds 0.0.0.0 inside the container), data in
`~/s3-lab/data/a` (hdd) and `~/s3-lab/data/b` (ssd), keys generated once into `~/s3-lab/conf/s3.json` and
`~/s3-lab/aws.env` (mode 600, never printed). Register it in IronWatch under S3 Workspace → Add node:

| Field | Value |
|---|---|
| Endpoint for S3 clients | what clients will use once nginx exposes it (`https://s3.<domain>`); for the lab the internal URL |
| S3 API | `http://s3-lab:8333` |
| Filer | `http://s3-lab:8888` |
| Master | `http://s3-lab:9333` |
| IAM API | `http://s3-lab:8111` |
| Admin key | from `~/s3-lab/aws.env` |

## How the pieces map

- **Storage target** = one disk tag of a node (`hdd`, `ssd`, …), read from the volume servers every 5 minutes with
  capacity and use. A bucket pinned to a target gets `filer.conf` location `/buckets/<name>/` → `diskType`, written
  before the bucket is created so the first write already lands there. Adding a disk never moves a bucket.
- **Bucket** = an S3 bucket (= a SeaweedFS collection). Buckets that exist on the engine but not in IronWatch are
  adopted on refresh; a bucket the engine lost is marked.
- **Access key** = an IAM user `iw-<name>-<rand>` with one inline policy `ironwatch` built from the key's grants:
  `Read` → GetObject, `Write` → PutObject / DeleteObject / multipart, `List` → ListBucket, `Tagging`; resources
  `arn:aws:s3:::bucket/prefix*`. Revoking deletes the user's keys, policy and user; the engine refuses the key
  within seconds. The secret is stored encrypted (`EncryptionUtil`) and returned once.
- **Team** (M2) = grants for portal users. Owners and administrators have every bucket; a member or viewer
  sees only the buckets granted to them under S3 Workspace → Team, down to a folder: `Read` to download,
  `Write` to upload, make folders and delete, `List` to see the folder (and the path down to it). Every object
  request is checked in `S3Service` against the person's grants (`s3-access.ts`); the engine's IAM is not involved
  for people, only for access keys. Grants can expire. Removing all grants takes the access away at once.
- **Share links** (M3) = a link to one file for people without an account, `https://<ironwatch>/s/<token>`: it
  expires (1 hour to 30 days), may need a password (argon2 hash), counts downloads, and is served through IronWatch
  (`POST /public/s3/share/:token/download`, rate limited), so revoking it under Share links stops it at once. The
  maker needs Read on the file; a member revokes their own links, an admin any. Links are forgotten 30 days after
  they expired.
- **Presigned URLs** (M3) = `GET /s3/buckets/:id/presign?key=&minutes=` signs a download URL to the node's public
  endpoint for S3-aware tools; it works once that endpoint is reachable from where the URL is used (the lab's
  `http://s3-lab:8333` is not, a public `https://s3.<domain>` through nginx will be).
- **Operations** (M4) = every 5 minutes an S3 check per node (list buckets with the admin key) and notices
  through the organization's alert channels, once when a problem appears and once when it clears: node not
  answering, S3 check failing while the node answers, a disk 85 % (warning) or 95 % (critical) full. Usage: one
  row per bucket and day (bytes, objects, egress and downloads through IronWatch) under S3 Workspace → Usage, with
  CSV; downloads straight from the S3 endpoint are not counted (the engine does not report them).
- **Backups** (M4) = a bucket copied to any S3-compatible destination outside the node (another IronWatch node,
  Backblaze B2, Wasabi, AWS S3), on a schedule (1 hour to a week): objects compared by key, size and modification
  time, new and changed ones streamed over, nothing deleted at the destination; a failed run sends a notice and
  the next run continues. Restore copies back what the bucket lacks (optionally one prefix). One run at a time per
  IronWatch (queue `s3-backup`); runs and their counts are kept under History.
- **Files** go through IronWatch (upload: temp file → multipart to the engine; download: streamed), so the lab
  needs no public endpoint. Presigned URLs and share links (M3) will hand clients to the endpoint directly.

## Verified on the lab (2026-11-06)

- AWS CLI compatibility 14 / 14 on 4.50 (0 / 14 usable on 3.80 because of the chunked-upload bug).
- Two disks: a bucket pinned to `ssd` writes only `/data/b`, one pinned to `hdd` only `/data/a`.
- IAM API: create-user, create-access-key, put-user-policy (prefix-scoped), reads inside the prefix, refused
  outside it, refused to write, refused another bucket, delete-access-key refused within seconds: 10 / 10.
- Backup drill (2026-11-06, M4 live): bucket `on-hdd` (3 objects, 3.2 MB) backed up by the scheduler to a second
  engine (`s3-lab-dest`, container on the same VPS standing in for an off-site target) in one run; one object
  deleted from the bucket; a restore through the real `S3BackupService.execute()` copied exactly that object back
  (1 copied, 2 unchanged) with the same size.
- Writing identities through the filer file `/etc/iam/identity.json` does **not** work on 4.x (the engine moved
  to `/etc/iam/identities/`); the IAM API is the supported way and the one IronWatch uses.

## Not yet

Agent-driven install on a customer VPS (preflight, disks by UUID, systemd), off-node backup, metering / billing, quotas, versioning, TLS endpoint through nginx.
