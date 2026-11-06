# Webyne S3 Workspace: how it fits next to IronWatch

Reading of `Webyne_S3_Workspace_Developer_Specification.pdf` (v1.0, November 2026) and the UI mock-up, written
2026-11-06 before any code. The specification itself says "proposed architecture, not yet implemented" and
"engineering sign-off required before any production deployment"; this note is the input for that sign-off.

## What the product is

A customer's Linux VPS becomes S3-compatible object storage with one click: an agent on the VPS installs an S3
engine, attaches independent disks / volumes as storage targets, and the Webyne portal manages buckets, team
members with prefix-level rights, scoped S3 keys, a browser file manager, share links, quotas, usage and audit.
The spec sizes it at 21 weeks for a team of seven (control API in Go, agent in Go, SeaweedFS S3 gateway,
Next.js console, separate repository).

## What already exists in IronWatch that this needs

| Spec item | In IronWatch today | Reuse |
|---|---|---|
| Organizations, users, roles, invitations, MFA, sessions | `organizations`, `users`, `OrganizationMember` (OWNER / ADMIN / MEMBER / VIEWER / CUSTOMER), JWT + API keys, audit | yes, as is; S3 roles Editor / Viewer map onto MEMBER / VIEWER with bucket grants on top |
| Outbound agent with token, heartbeat, allow-lists, relay | DC agent (`ironwatch-agent.mjs`, WSS, token hashed, 1.3.0) | yes: the "node agent" is the same program with disk / service commands behind an explicit allow-list, or a sibling built the same way |
| Encrypted secrets shown once | `EncryptionUtil`, credential vault, agent tokens | yes |
| Audit events, notifications (Telegram / Slack / e-mail / push), notification center | `AuditService`, `NotificationsService`, inbox | yes |
| Jobs with progress, retries | BullMQ queues (`discovery`, monitoring) | yes |
| Metrics storage, dashboards, PDF / Excel reports | `metric_readings`, inventory reports | yes for usage / quota graphs |
| Next.js console, design system, mobile app | `apps/frontend`, `apps/mobile` | yes; the mock-up is the IronWatch look |

Building it inside this monorepo (NestJS control API, Node agent, Next.js UI) instead of a second Go stack
removes roughly a third of the spec's work and keeps one login, one audit log, one deploy. The S3 protocol is
not written by us either way: the engine does it.

## Decisions needed before week 1

1. **Where it lives.** A) Module inside IronWatch (recommended: `apps/backend/src/modules/s3`, pages under
   `/s3/...`, the DC agent grows a `storage` command set) or B) the separate Go product the spec describes.
2. **S3 engine.** SeaweedFS (Apache-2.0, single binary, S3 gateway, the spec's suggestion), MinIO (AGPL-3.0:
   a commercial SaaS around it needs a licence or an open-source release), Garage (AGPL-3.0), Ceph RGW (too
   heavy for one VPS). Recommended: SeaweedFS, verified first with the AWS CLI / SDK compatibility tests the spec
   asks for (week 1–3 gate).
3. **First target machine.** Where the first activation runs: a Webyne lab VPS (recommended) or a customer VPS.
   The agent needs root-equivalent helpers for disks and systemd; that is a different trust level than the DC
   agent, so the first node should be ours.
4. **Backups.** Off-node backup is a product requirement (single VPS = no HA). Where do backups go: a second
   Webyne VPS, an existing S3 (Backblaze / Wasabi / AWS), or the customer's choice?
5. **Billing.** Metering (logical bytes, provisioned bytes, requests, egress) is in scope; is invoicing through
   WHMCS (see `docs/WHMCS.md`) or inside IronWatch?

## Milestones if built inside IronWatch

| Milestone | Content | Gate |
|---|---|---|
| M0 Engine proof (1–2 weeks) | SeaweedFS on a lab VPS by hand; AWS CLI / boto3 tests: PUT, GET, LIST, DELETE, multipart, pagination, metadata, presigned URLs; two volumes, two buckets on separate targets; disk-full and reboot tests | compatibility report, go / no-go on the engine |
| M1 Node + storage (3 weeks) | `nodes`, `volumes`, `storage_targets` tables; agent `storage` commands behind an allow-list (list disks by UUID, mount checks, never the root disk, install / start / stop the engine via systemd); enrollment with a single-use token; preflight checks; Nodes and Storage pages with the attach wizard from the mock-up | activation of a lab VPS end to end, idempotent and resumable |
| M2 Buckets + team (3 weeks) | `buckets`, `access_grants`, `service_accounts`, `api_keys`; bucket create / delete mapped to a target; grants per bucket and prefix enforced both in the portal and in the engine's IAM; scoped S3 keys shown once; Buckets, Team, Access keys pages | cross-tenant and prefix negative tests pass |
| M3 Files + sharing (2 weeks) | File manager (prefix navigation, multipart upload, download, rename / copy) through a file gateway issuing short-lived scoped access; share links with expiry and optional password; Sharing page | AWS SDK still passes; share-link expiry tested |
| M4 Operations (2 weeks) | Heartbeat, free space, read-only mount, I/O error, S3 probe and TLS-expiry monitoring into the existing alerting; off-node backup job and restore drill; usage metering daily; Usage / Audit pages | restore from off-node backup demonstrated |
| M5 Hardening (2 weeks) | Penetration test, SBOM / dependency scan, runbooks (upgrade, rollback, lost key, failed disk), limited beta | zero known critical findings |

About 13–14 weeks for one developer working full time; the spec's 21 weeks assume a larger scope (separate
stack, external VPS onboarding, distributed pools) that stays Phase 2.

## Not changed by this note

Nothing in IronWatch was modified for S3 Workspace. The DC agent keeps its four commands (`open`, `probe`,
`close`, `arp`); no disk or service command exists until M1 is approved.
