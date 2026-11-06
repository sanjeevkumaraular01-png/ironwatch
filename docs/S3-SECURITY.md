# S3 Workspace: security and compatibility report (M5)

Review of the S3 Workspace module against the threats the specification names, done 2026-11-06 on commit after
`59acdc2`, with what was found and what was changed. Scope: `apps/backend/src/modules/s3`, the S3 pages, the lab
engine. Not a third-party penetration test; one is still due before the product is sold.

## Dependencies

| Check | Result |
|---|---|
| `npm audit --omit=dev` before | 22 known vulnerabilities in production dependencies: 1 critical (`fast-xml-parser`, pulled in by the AWS SDK added for S3), 2 high (`follow-redirects` via axios, `joi`), 19 moderate (AWS SDK chain) |
| after `npm audit fix` (no breaking changes) | **0** in production dependencies; 7 low + 31 moderate remain in development-only tooling (eslint, jest, next tooling), none shipped in the images |
| SBOM | `scripts/security/sbom.mjs` writes CycloneDX 1.5 from the lock file: `docs/security/sbom-backend.cdx.json` (448 production components), `docs/security/sbom-frontend.cdx.json` (223). npm's own `npm sbom` refuses the tree because of older peer ranges declared by `@nestjs/axios` and `@nestjs/jwt` against NestJS 12; they work, the ranges are just stale. Re-run the script with every release. |
| Licenses in the SBOM | MIT, Apache-2.0, ISC, BSD, MPL-2.0, 0BSD, CC-BY-4.0 (font data), one `(MIT OR GPL-3.0-or-later)` dual licence used under MIT. SeaweedFS itself is Apache-2.0. No AGPL in the shipped code. |

## Threats from the specification

| Threat | Status |
|---|---|
| Cross-tenant access | Every S3 table carries `organizationId`; every query filters on it; a bucket, key, backup, share or node of another organization answers 404. Portal users below admin see only granted buckets (`s3-access.ts`, tests). |
| Path traversal | Object keys and prefixes are refused when they contain a `.`/`..` segment, a backslash, control characters, or exceed 1024 bytes (`keyProblem`, tests). Keys are never used as file-system paths in IronWatch; uploads go to a temp file with a generated name. |
| SSRF through engine / backup endpoints | Only owners and admins enter endpoints; they are refused when not `http(s)`, when they carry credentials, point at loopback, or at link-local / cloud-metadata addresses (`endpointProblem`, tests). Added in M5. |
| Presigned URL misuse | Lifetime capped at 7 days, signed for one object with `Content-Disposition: attachment`; needs Read on the object. Cannot be revoked (documented); share links through IronWatch are the revocable path. |
| Token replay / guessing | Share tokens: 24 random bytes (48 hex) from `crypto.randomBytes`; info and download routes are public but rate limited (30 / 10 per minute per IP); a password, when set, is argon2-hashed and checked server-side. |
| Privilege escalation | Node, bucket, key, backup and team management: `assertAdmin` in the service on top of `@Roles(ADMIN)` on the route. Members cannot grant themselves anything; owners/admins cannot be given grants (they have everything). Engine keys for applications are IAM users with one inline policy limited to the granted buckets and prefixes (verified on the lab: reads inside the prefix, refused outside, refused to write, refused other buckets). |
| Secrets at rest / in transit | Node admin secret, application key secrets and backup destination secrets are encrypted with `EncryptionUtil` (AES, `ENCRYPTION_KEY`); never returned by list endpoints (tests check the fields are absent); an application key's secret is returned once at creation. Audit records carry names and access-key ids, never secrets. The lab admin key that was printed once during M0 was rotated the same hour. |
| Logs | Engine and backup errors are logged with messages, not credentials. |
| Rate limiting | **Found in M5:** `@nestjs/throttler` was configured (100 requests / 60 s) and `@Throttle` decorators existed on sensitive routes, but `ThrottlerGuard` was never registered, so no limit was enforced anywhere in the API. Fixed: the guard is global (`APP_GUARD`), the default is 600 requests / minute per client IP (`RATE_LIMIT_MAX`), with tighter limits on login, public share routes (30 / 10 per min), uploads (120 / min) and share creation (30 / min). nginx passes the client IP and Express trusts the proxy, so limits are per real client. |
| CSRF | The API accepts the JWT from the `Authorization` header and from an `httpOnly`, `SameSite=Strict` cookie; cross-site requests do not carry the cookie. |
| XSS through stored objects | Downloads are always `attachment` with `X-Content-Type-Options: nosniff`; nothing from a bucket is rendered inline by IronWatch. The share page shows only the file name (React-escaped). |
| Upload abuse | 5 GB per file through the browser, temp file removed after the engine accepted it, 120 uploads / minute per IP. |
| Agent command execution | Unchanged: the DC agent understands `open`, `probe`, `close`, `arp`; no storage or shell commands exist yet (the agent-driven install is a later milestone and will use an allow-listed helper, not a shell). |
| mTLS for the agent | Not implemented (token over TLS, hashed at rest); listed as open in `DISCOVERY-PHASE0.md`. |

## Engine compatibility (M0, lab)

SeaweedFS 4.50: AWS CLI compatibility 14 / 14; 3.80 fails (chunked uploads stored raw). Disk pinning through
`filer.conf`; identities through the IAM API only. Details in `S3-WORKSPACE.md`.

## Open before production

1. Third-party penetration test of the S3 pages and public share routes.
2. Public S3 endpoint behind nginx with TLS (needs the domain); until then presigned URLs are unusable outside the
   docker network and the lab endpoint is internal only.
3. A real off-site backup destination (B2 / Wasabi / another VPS); the drill used a second engine on the same VPS.
4. Agent-driven install with disk safety (never the root disk, never a mounted disk without explicit choice).
5. Per-link failure lockout for share passwords on top of the per-IP limit, if the public page is exposed widely.
