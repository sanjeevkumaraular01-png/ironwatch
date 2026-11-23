# Webyne IronWatch: production deployment on a VPS

This is the main guide. Related pages:
[Environment variables](ENVIRONMENT.md) · [Docker](DOCKER.md) · [Database, migrations and backups](DATABASE.md) ·
[BMC / IPMI / Redfish](BMC.md) · [Troubleshooting](TROUBLESHOOTING.md) · [DC agents](../DC-AGENTS.md)

## Architecture

```
                         Internet
                            │  443 (HTTPS)   80 (Let's Encrypt + redirect)
                 ┌──────────▼───────────────────────────────────────────┐
  VPS (Ubuntu)   │ nginx  (TLS, HSTS, rate limits, security headers)    │
  ufw: 22/80/443 │   ironwatch.example.com      api.ironwatch.example.com│
                 │   /            → frontend    /api/v1, WebSockets     │
                 │   /api/v1      → backend      → backend              │
                 │   /socket.io   → backend  (live updates)             │
                 │   /kvm/ws      → backend  (noVNC console)            │
                 │   /agent/ws    → backend  (DC agents)                │
                 └──────┬───────────────────┬───────────────────────────┘
                        │ Docker network 172.20.0.0/16 (private)
            ┌───────────▼──────┐   ┌────────▼─────────────────────────────┐
            │ frontend         │   │ backend (NestJS)                     │
            │ Next.js :3000    │   │ REST + socket.io + Bull workers      │
            └──────────────────┘   │ (monitoring / discovery / firmware)  │
                                   └──┬──────────────┬──────────────┬─────┘
                       ┌──────────────▼──┐  ┌────────▼───────┐      │ Redfish / IPMI / VNC
                       │ PostgreSQL 16   │  │ Redis 7        │      │
                       │ volume, private │  │ password, AOF  │      ├──► public BMC IPs (direct)
                       └───────┬─────────┘  └────────────────┘      │
                       ┌───────▼─────────┐                          └──► DC agent (WebSocket, outbound
                       │ db-backup       │ daily pg_dump → ./backups      from each data center) ──►
                       └─────────────────┘                                10.x BMC networks
  certbot (profile letsencrypt): obtains + renews the certificate, nginx reloads every 6 h
```

PostgreSQL (5432), Redis (6379) and the backend (4000) listen on `127.0.0.1` only.
Only nginx is published on 80/443.

## 1. VPS requirements

| | Minimum | Recommended (≈ 200 servers) |
|---|---|---|
| OS | Ubuntu 22.04 / 24.04 LTS or Debian 12, 64-bit | Ubuntu 24.04 LTS |
| CPU | 2 vCPU | 4 vCPU |
| RAM | 4 GB (2 GB + swap works, builds are slow) | 8 GB |
| Disk | 40 GB SSD | 80 GB SSD (metrics, backups) |
| Network | Public IPv4, ports 80 and 443 reachable | Same |
| Access | SSH as root or a sudo user | SSH key login |

A VPS in India (Mumbai/Delhi) keeps latency to your data centers low. The VPS needs
outbound HTTPS to reach public BMCs directly; private BMC networks are reached through
[DC agents](../DC-AGENTS.md), which connect *to* the VPS.

## 2. Domain and DNS

> Ports 80/443 already taken by another nginx on the VPS? See [DOMAIN.md](DOMAIN.md): the host nginx fronts IronWatch on the domain and IronWatch stays on 8080/8443.

Create two **A records** pointing at the VPS public IP (TTL 300 is fine):

| Name | Type | Value | Used for |
|---|---|---|---|
| `ironwatch.example.com` | A | `<VPS IP>` | Web UI, `/api/v1`, all WebSockets, DC agents |
| `api.ironwatch.example.com` | A | `<VPS IP>` | Optional: API for scripts and integrations |

The UI calls the API on its **own** domain (`/api/v1`), so there is no cross-origin traffic,
cookies stay first-party and CORS stays strict. The `api.` subdomain serves the same API for
other tools. Let's Encrypt issues one certificate for both names, so **both records must exist
before the first deploy** (or leave `API_DOMAIN` out). Check with `dig +short ironwatch.example.com`.

## 3. Deploy (exact commands)

On your computer, package the code (the repository has no remote yet):

```bash
git archive --format=zip -o ironwatch.zip HEAD
scp ironwatch.zip root@<VPS IP>:/opt/
```

On the VPS, as root:

```bash
apt-get update && apt-get install -y unzip
mkdir -p /opt/ironwatch && cd /opt/ironwatch && unzip -o /opt/ironwatch.zip
bash scripts/deploy/vps-setup.sh
DOMAIN=ironwatch.example.com API_DOMAIN=api.ironwatch.example.com \
LETSENCRYPT_EMAIL=ops@example.com ADMIN_EMAIL=admin@example.com \
bash scripts/deploy/deploy.sh
```

`deploy.sh` on first run:

1. creates `infrastructure/docker/.env` (mode 600) with random secrets for the database, Redis,
   JWT and credential encryption;
2. generates an admin password into `infrastructure/docker/ADMIN_PASSWORD.txt` (root-only)
   unless you pass `ADMIN_PASSWORD=...` yourself;
3. builds the images, starts everything, waits until the backend reports ready;
4. runs `scripts/deploy/check.sh` (containers, readiness, HTTPS, exposed ports, backups).

The certbot container then requests the Let's Encrypt certificate (agreeing to the Let's Encrypt
Subscriber Agreement for `LETSENCRYPT_EMAIL`). Watch it with
`docker compose -f infrastructure/docker/docker-compose.yml logs -f certbot`. Once it says
*certificate installed*, run:

```bash
cd /opt/ironwatch/infrastructure/docker
docker compose exec nginx nginx -s reload
sed -i 's/^HSTS_MAX_AGE=.*/HSTS_MAX_AGE=31536000/' .env && docker compose up -d nginx
bash ../../scripts/deploy/check.sh
```

### Updating to a new version

```bash
cd /opt/ironwatch && unzip -o /opt/ironwatch.zip      # or git pull
bash scripts/deploy/deploy.sh                          # rebuilds, applies migrations, restarts
```

Database migrations run automatically when the backend container starts
(`prisma migrate deploy`); see [DATABASE.md](DATABASE.md).

## 4. Production URLs

| URL | What |
|---|---|
| `https://ironwatch.example.com` | Web UI (login page) |
| `https://ironwatch.example.com/api/v1/health` | Backend liveness |
| `https://ironwatch.example.com/api/v1/health/ready` | Readiness: DB, Redis, job workers, WebSocket, BMC polling (503 when not ready) |
| `https://ironwatch.example.com/health` | nginx liveness |
| `wss://ironwatch.example.com/socket.io/` | Live updates |
| `wss://ironwatch.example.com/kvm/ws` | KVM console |
| `wss://ironwatch.example.com/agent/ws` | DC agents |
| `https://api.ironwatch.example.com/api/v1/...` | Same API on the API subdomain |

API docs (`/docs`) and Prometheus metrics (`/api/v1/metrics`) are not served publicly in production.

## 5. First login and admin

The first admin is created only when the database is empty, from `ADMIN_EMAIL` /
`ADMIN_PASSWORD` in `.env`. No demo users or sample servers are created
(`SEED_DEMO_DATA` is off). After logging in:

1. change the admin password (top-right menu → Profile);
2. delete `infrastructure/docker/ADMIN_PASSWORD.txt`;
3. add more users under **Users**.

## 6. Security checklist

- [x] HTTPS only: port 80 answers only Let's Encrypt challenges and redirects everything else.
- [x] HSTS once the trusted certificate is installed (`HSTS_MAX_AGE=31536000`).
- [x] Refresh-token cookie is `HttpOnly`, `SameSite=Strict`, `Secure` over HTTPS.
- [x] Backend refuses to start in production with missing, default or short secrets.
- [x] Secrets only in `.env` (mode 600, git-ignored); stored BMC passwords and alert tokens are
      AES-encrypted with `ENCRYPTION_KEY`.
- [x] PostgreSQL, Redis and backend bound to `127.0.0.1`; ufw allows 22/80/443 only; fail2ban on SSH.
- [x] Rate limits in nginx (API 600/min/IP, login and token refresh 10/min/IP, HTTP 429 above that),
      account lockout after repeated failed logins, and automatic IP blocking on brute force,
      password spraying or scanning (Security page).
- [x] Input validation on every API body (whitelist, unknown fields rejected); error details hidden in production.
- [x] CORS limited to `FRONTEND_URL`; WebSocket connections need a valid JWT and org membership.
- [x] Logs do not contain passwords or tokens; container logs rotate (5 × 20 MB per service).
- [ ] Change the generated admin password after the first login.
- [ ] Keep an off-server copy of the backups (see [DATABASE.md](DATABASE.md)).

## 7. Restart and reboot behaviour

All long-running containers use `restart: unless-stopped` and Docker is enabled at boot
(`systemctl enable docker`), so after `reboot` the whole stack comes back by itself. Verify with
`bash scripts/deploy/check.sh` a minute after the VPS is up.
