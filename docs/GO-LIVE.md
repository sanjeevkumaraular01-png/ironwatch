# Webyne IronWatch — Go-Live Checklist (adding real servers)

This is the practical order of operations for putting Webyne IronWatch in front of real hardware.
Everything below was exercised end-to-end against a mock BMC before this document was written;
the only thing that changes with real hardware is vendor behaviour.

## 0. Where Webyne IronWatch runs matters

| Feature | What it needs on the Webyne IronWatch host |
|---|---|
| Redfish (recommended) | HTTPS reachability to the BMC (default port 443). Nothing to install. |
| IPMI power / sensors | `ipmitool` binary on the host **and** UDP 623 open to the BMC. The Docker backend image installs it; plain Windows does **not** have it — on Windows, add Redfish credentials and Webyne IronWatch transparently falls back to Redfish for the IPMI page. |
| HTML5 KVM | TCP reachability to the BMC's VNC port (5900 on Supermicro/ASRock Rack/OpenBMC). Dell iDRAC and HPE iLO do not expose VNC — use the **Open BMC Web UI** button for those. |
| Firmware update | BMC must be able to download from Webyne IronWatch: set `BACKEND_PUBLIC_URL` (see §1) to a URL the BMC can reach. |
| Virtual media | Same as firmware: the ISO is served from `BACKEND_PUBLIC_URL/uploads/virtual-media/…`. |
| Proxmox | HTTPS to `https://<pve-host>:8006`. |
| Discovery | ICMP + TCP from the host to the target subnet (UDP 623 for the IPMI probe). |

**Recommendation:** run the backend in Docker (`infrastructure/docker/docker-compose.yml`) or on a Linux box in the management VLAN. Windows is fine for the UI/dev, and works for everything except native IPMI.

**BMCs on private networks in several data centers** (e.g. `10.12.12.0/24` at Yotta, CtrlS, NTT): run IronWatch on a public HTTPS address and put one **DC agent** in each data center. It dials out to IronWatch, so you need no VPN or open ports. Redfish, sensors, inventory and KVM then work from anywhere. See [DC-AGENTS.md](DC-AGENTS.md).

## 1a. Docker deployment (recommended)

The full production procedure (VPS, domain, Let's Encrypt, firewall, backups) is in
**[deploy/PRODUCTION.md](deploy/PRODUCTION.md)**. In short, on the server:

```bash
bash scripts/deploy/vps-setup.sh
DOMAIN=ironwatch.example.com LETSENCRYPT_EMAIL=ops@example.com bash scripts/deploy/deploy.sh
```

- nginx serves the UI on `https://DOMAIN` and forwards `/api`, `/socket.io`, `/kvm/ws` and `/agent/ws` to the backend. Port 80 only answers Let's Encrypt and redirects to HTTPS.
- **HTTPS:** a self-signed certificate is used until Let's Encrypt succeeds (`COMPOSE_PROFILES=letsencrypt`). Your own certificate also works: put `server.crt` (full chain) and `server.key` in `nginx/certs/` and drop the `letsencrypt` profile.
- **Backups:** the `db-backup` service writes `backups/nexusbmc-<date>.dump` every 24 h and keeps 14 days ([deploy/DATABASE.md](deploy/DATABASE.md)).
- On every start the backend applies database migrations (`prisma migrate deploy`). On an empty database it also creates the admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD`. No demo user or sample servers are created unless `SEED_DEMO_DATA=true`.
- The backend refuses to start in production with missing, default or short secrets.
- Postgres, Redis and the backend port are published on `127.0.0.1` only (`BACKEND_BIND=0.0.0.0` only when LAN BMCs must download ISO/firmware images from port 4000).
- Back up the `postgres_data` volume and your `.env`. The `ENCRYPTION_KEY` value is required to read the stored BMC passwords.

## 1b. Bare-metal environment (`apps/backend/.env`), change before exposing to a network

```
NODE_ENV=production
JWT_SECRET=<64 random hex>            # openssl rand -hex 32
JWT_REFRESH_SECRET=<64 random hex>
ENCRYPTION_KEY=<64 hex chars = 32 bytes> # encrypts every BMC password at rest — back this up; losing it means re-entering all credentials
CORS_ORIGIN=https://nexusbmc.example.com
BACKEND_PUBLIC_URL=https://nexusbmc.example.com   # BMCs pull firmware/ISO images from here
MONITORING_INTERVAL_SECONDS=300       # collection cadence (default 5 min)
METRICS_RETENTION_DAYS=90
SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASSWORD / SMTP_FROM   # for email alert channels
```
Frontend: `NEXT_PUBLIC_API_URL=https://nexusbmc.example.com/api/v1`.

Change the seeded admin password on first login (Users → admin → …) or reseed with your own `ADMIN_PASSWORD`.

## 2. Clean out the demo data (optional)

Only databases seeded with `SEED_DEMO_DATA=true`, or seeded before that flag existed, contain `server-001..003`, `esxi-001` and `proxmox-001` with fake IPs. The collector keeps them OFFLINE.
Assets → select all → **Delete**. (Alert rules "Fan Speed Critical" / "High CPU Temperature" are useful — keep them.)

## 3. Add a server (per machine, ~1 minute)

1. **Assets → Add Asset** — hostname, host IP, **BMC/IPMI IP**, type (Server / BMC / iDRAC / iLO …), vendor/model.
   Or run **Discovery** on the management subnet and press **Import** on each row.
2. Open the asset → **Credentials** tab → *Add Credential*:
   - **Redfish** — username/password of the BMC, port 443. Press **Test** → you should see `Redfish OK — <vendor> <model>, power On`.
   - **IPMI** (only if Redfish isn't available on that BMC, and only on a host with `ipmitool`).
3. **Monitoring** tab → **Collect now**. Within ~10 s the asset flips to **ONLINE**, BIOS version is filled in, and temperature / fan / power charts start.
   From then on collection runs automatically every 5 minutes; **Alerts** are evaluated after every collection.
4. **IPMI** page → select the server → power state, inlet temperature, fan RPM, watts, and the Power On/Off/Cycle/Reset buttons now act on the real BMC.
5. **KVM** page → select → *Connect* (port 5900, BMC VNC password if set).

### Vendor notes
| Vendor | Redfish user | Notes |
|---|---|---|
| Dell iDRAC 8/9 | `root` (default `calvin`) | Enable Redfish in iDRAC settings (on by default on iDRAC 9). |
| HPE iLO 4/5/6 | `Administrator` | Redfish on by default. |
| Lenovo XClarity | `USERID` | |
| Supermicro X11/X12/H12 | `ADMIN` | Redfish licence may be needed for firmware/virtual media; VNC on 5900 works for KVM. |
| OpenBMC | `root` | Redfish + VNC (obmc-ikvm) on 5900. |
| Older boards (IPMI 2.0 only) | | Use IPMI credentials; needs `ipmitool` on the host. |

## 4. Alerts & notifications

1. Alerts → **Channels** → **Add Channel**, then **Send test** on it. Each type shows its own setup steps:
   - **Telegram** (free, recommended for phones): create a bot with @BotFather, press Start in the bot (or add it to your team group), paste the token and click **Find my chat**.
   - **WhatsApp**: either **Meta WhatsApp Cloud API** (your own business number plus an approved Utility template such as `server_alert` with body `IronWatch alert: {{1}}`; Meta charges per business-initiated conversation), or **Twilio** (its free sandbox is fine for trying it out: each phone first sends the `join …` code to the sandbox number).
   - **Email**: set `SMTP_USER` (your Gmail address) and `SMTP_PASSWORD` (a Google **App Password**, not your normal password) in `.env` and restart the backend. The channel dialog says whether email is set up.
   - **Slack** (incoming webhook URL) and **Webhook** (JSON POST to any URL).
   Bot tokens, access tokens and webhook URLs are stored encrypted with `ENCRYPTION_KEY`, and the browser never sees them again after you save.
2. Alerts → **Rules** → **New Rule** → choose *Alert when*:
   - **A server goes offline**: fires once the BMC has not answered for the minutes you set (default 15 = three missed 5-minute checks, so one check lost behind a busy agent link does not page anyone), resolves when it answers again.
   - **A sensor crosses a threshold**: CPU/inlet/exhaust temperature, fan RPM, power, voltage rails, usage.
   - **Server health is degraded or critical**.
   Tick the channels under **Notify**. A rule with no channel only shows alerts on the Alerts page.
3. Default rules: Server Offline (critical), High CPU Temperature > 80 °C, Fan Speed < 500 RPM (checks every fan), High Inlet Temperature > 32 °C.

Notifications are sent when a rule first fires and again when it clears. A cooldown stops repeat alerts for a flapping server. Rule alerts always reach the IronWatch app on registered phones (Account → Alerts on this phone), whichever channels the rule uses.

## 5. Proxmox / VMware

- **Proxmox → Add Cluster** — host, user (`root`), realm (`pam`), password. Webyne IronWatch syncs nodes and VMs immediately and every 5 minutes; VM start/shutdown/reboot act on the cluster.
- **VMware** — add the ESXi/vCenter host as an asset of type *VMware Host* and give it a **VMware** credential; VMs are listed live from vSphere.

## 6. Firmware

Firmware → **Upload Firmware** (select asset, component BMC/BIOS, file). The job runs through the BMC's Redfish `UpdateService.SimpleUpdate`, pulling the image from `BACKEND_PUBLIC_URL/uploads/firmware/…`, and tracks the BMC task until it completes. Requires a Redfish credential on the asset.

## 7. Backups

What must be backed up:
- PostgreSQL (all inventory, credentials, readings)
- `ENCRYPTION_KEY` from `.env` (without it stored credentials cannot be decrypted)
- `apps/backend/uploads/` or the `uploads_data` volume (firmware + ISO library)

**Docker:** the `db-backup` service does the database automatically (`BACKUP_INTERVAL_HOURS`, `BACKUP_KEEP_DAYS`). For an extra backup right now:

```bash
docker compose run --rm -e BACKUP_ONCE=1 db-backup
```

**Windows without Docker:** run the script by hand or from Task Scheduler (daily, "Start in" = the repo folder). It writes to `backups\` and keeps 14 days.

```bash
powershell -ExecutionPolicy Bypass -File scripts/backup-db.ps1
```

**Restore** into an empty database (stop the backend first):

```bash
pg_restore --no-owner --clean --if-exists -d "postgresql://USER:PASSWORD@HOST:PORT/nexusbmc" backups/nexusbmc-YYYYMMDD-HHMMSS.dump
```

Copy the backup folder to another machine or disk regularly. A backup on the same disk does not survive a disk failure.

## 8. Attack detection (Administration → Security)

IronWatch watches two places and shows who attacked, from where, and what they tried:

- **IronWatch itself:** every failed login is recorded with the source IP and browser. Automatic incidents:
  - **Brute force:** 5 failed logins from one IP in 10 min. The IP is blocked for 60 min.
  - **Password spraying:** one IP trying 3 or more accounts. Blocked for 60 min.
  - **Distributed attack:** one account attacked from 5 or more IPs in 30 min. Turn on MFA for that account.
  - **Scanning:** 40 rejected requests (401/403/404) from one IP in a minute. Blocked for 30 min.
- **Your servers' BMCs:** every 5 minutes IronWatch reads the BMC's own logs over Redfish (Dell iDRAC Lifecycle log, HPE iLO event log, OpenBMC and others) and imports logins with their source IP. Needs a Redfish credential on the server.
  - **BMC brute force:** 5 failed BMC logins from one IP in 60 min.
  - **Login after failures:** a successful BMC login from an IP that failed 3 or more times in 24 h. Treat as a possible break-in and change that BMC password.

For each attacking IP the Security page shows the owning organisation, network, country and reverse DNS from the public registries, and marks Tor exit nodes. Incidents go to the same alert channels as other alerts.

Blocking in IronWatch only protects IronWatch. An attacker hitting a BMC directly must be blocked on the firewall in front of that BMC, or better, keep BMCs off the internet.

Settings (in `.env`): `SECURITY_ALLOWLIST` (office/VPN IPs or CIDRs that are never auto-blocked; localhost never is), `SECURITY_AUTO_BLOCK=false` to only alert, `SECURITY_IP_LOOKUP=false` to skip the registry lookups. Thresholds: `SECURITY_BRUTE_FORCE_ATTEMPTS`, `SECURITY_LOGIN_BLOCK_MIN`, `SECURITY_SCAN_ERRORS`, `SECURITY_BMC_BRUTE_FORCE_ATTEMPTS` and similar.

If you lock yourself out, remove the block from another address on the Security page, or delete the row from the `blocked_ips` table.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Asset stays OFFLINE | Host cannot ping the asset IP and no credential answered. Check VLAN/firewall; press *Collect now* after fixing. |
| Credentials **Test** says `Redfish error: ... 401` | Wrong user/password or account lacks Redfish role. |
| `Redfish error: ... ECONNREFUSED / EHOSTUNREACH` | BMC IP/port wrong or not routable from the Webyne IronWatch host. |
| `IPMI command failed: ipmitool is not installed` | Host has no ipmitool — add a Redfish credential instead (automatic fallback), or run the backend in Docker/Linux. |
| KVM "Connection ... failed" | BMC has no VNC service on that port (iDRAC/iLO) or VNC disabled in BMC settings. |
| Firmware/virtual media fails with "download" errors on the BMC | `BACKEND_PUBLIC_URL` is not reachable from the BMC network. |
