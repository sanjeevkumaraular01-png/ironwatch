# S3 Workspace runbooks

What to do when something happens to a storage node, a key or the data. Every step here was written against the
lab node (`s3-lab` on the VPS); adapt names and paths for a customer node. IronWatch itself: see
`docs/deploy/PRODUCTION.md` for its own backups and rollback.

## 1. A node is "not answering" (notice: *Storage node X is not answering*)

1. On the machine: `docker ps --filter name=s3-lab` (or `systemctl status seaweedfs` once installed by the agent).
   `docker logs --tail 50 s3-lab` says why it stopped (disk full, bad flag, OOM).
2. Start it: `docker start s3-lab`. It keeps its data in `~/s3-lab/data`; nothing is lost by a restart.
3. IronWatch reads the node again within 5 minutes and sends *Storage node X is back*. Press **Read now** on the
   node to do it at once.
4. If the container is gone: `sh infrastructure/s3-lab/lab-up.sh` recreates it with the same data directories and
   the same admin key (`~/s3-lab/conf/s3.json` is kept).

## 2. The S3 check fails while the node answers (notice: *S3 on X refuses the admin key*)

The engine runs but the admin key IronWatch holds is wrong or was changed on the engine.

1. Compare: `cat ~/s3-lab/aws.env` on the node (access key only) with the node's **Admin access key** in IronWatch.
2. Rotate properly (runbook 4) rather than editing one side.

## 3. A disk is 85 % / 95 % full

- Buckets pinned to that disk stop accepting writes when it is full; reads keep working.
- Short term: delete what is not needed (file manager, or an S3 client with a key that has Write), or move a
  bucket: create a bucket on another disk, copy with `aws s3 sync s3://old s3://new --endpoint-url …`, point
  clients at the new name, delete the old bucket. The engine does not move a bucket between disks in place.
- Long term: add a disk to the machine, add a directory to `-dir=` with a new tag in `-volume.disk=`, restart the
  engine; the new disk appears as a storage target within 5 minutes and new buckets can be pinned to it.

## 4. Rotate the node's admin key

1. On the node, generate a new key pair and write it into `conf/s3.json` (same shape as the existing one), keep
   the old identity in the file for the moment.
2. Restart the engine (`docker restart s3-lab`); the static config is read at start.
3. In IronWatch: remove the node (its buckets stay in the engine; remove the bucket records first if IronWatch
   refuses) and add it again with the new key, or run the registration script in the backend container with the
   new key (`/tmp/s3-register-node.js` pattern: Prisma update of `adminAccessKey` and the encrypted
   `adminSecretKey`). Access keys made for applications are IAM users on the engine and are not affected.
4. Remove the old identity from `conf/s3.json`, restart once more, check that the node tile says *S3 check passes*.
5. Never paste a key into a chat, ticket or log. If one was exposed, rotate it the same day.

## 5. An application key was leaked

S3 Workspace → Access keys → revoke it. The engine refuses it within seconds (checked on the lab: a revoked key
fails on the next request). Make a new key with the same grants and hand it to the application through its own
secret store. The audit log shows every bucket operation IronWatch itself performed; what the leaked key did
directly against the engine is in the engine's access log (`docker logs s3-lab`), not in IronWatch.

## 6. A share link must stop

S3 Workspace → Share links → revoke. Downloads go through IronWatch, so the link dies at once; a presigned URL
(`/presign`) cannot be revoked before it expires, which is why its lifetime is capped at 7 days.

## 7. A disk failed or data was deleted by mistake

1. Do not write to the affected bucket while deciding.
2. S3 Workspace → Backups → the bucket's backup → **History** shows the last successful run and its counts.
3. **Restore** copies back every object the bucket lacks (or holds in another size) from the destination; with a
   prefix only that folder. It never deletes anything in the bucket. The lab drill (2026-11-06): one object
   deleted, restore copied exactly that one back with the same size.
4. A whole disk gone: create the bucket again on a healthy disk (same name), then Restore; keys and grants on
   the bucket keep working because they are by bucket name.
5. If there is no backup: the data is gone. A single node is not highly available; every bucket that matters needs
   a backup with a destination on another machine.

## 8. Upgrade the engine

1. Check the release notes for the S3 gateway. Stay on 4.50 or newer (3.x corrupts uploads from current AWS
   SDKs).
2. `docker pull chrislusf/seaweedfs:<version>`; set `IMG=` in `lab-up.sh` (or the systemd unit) and restart. Data
   format is forward compatible within 4.x; take a backup run first anyway.
3. After the restart: node tile *S3 check passes*, upload and download one file in the file manager, run one
   backup. Roll back by starting the previous image on the same data directory.

## 9. Upgrade or roll back IronWatch itself

Deploy: the usual build on the VPS (backup dump first, images tagged `:prev`). Roll back: `docker tag
nexusbmc-backend:prev nexusbmc-backend:latest && docker compose up -d backend` (same for the frontend); a
migration that was applied stays applied and is harmless for the older code (additive only). The S3 tables are
never dropped by a migration.

## 10. Move a customer off a node

Make a backup to the destination of their choice (any S3-compatible endpoint), run it, verify the counts in
History, hand over the destination keys, then delete the buckets (with force) and revoke the keys. Nothing is
deleted at the destination by IronWatch.
