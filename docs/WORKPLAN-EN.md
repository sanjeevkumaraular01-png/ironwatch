# IronWatch — Work Plan

Owners: **Webyne** = Webyne operations / system administrator · **Network** = network and VMware team · **Development** = IronWatch development (Claude)

IronWatch is Webyne's multi-vendor server management platform (Dell iDRAC, HPE iLO and other BMCs). It is live at https://163.227.190.66:8443. This plan lists the open work in priority order, the add-ons and UI upgrades proposed, and a hosting recommendation.

## A. Blockers — first thing in the morning

| # | Task | Owner | Why it matters |
|---|------|-------|----------------|
| 1 | Re-attach the IronWatch VM's second network adapter (BMC VLAN, IP **10.12.12.250/16**) | Network | The adapter has disappeared from the VM. Without it, no Sector 80 server or switch is reachable. Every request to a BMC on 10.12.x currently waits 24 seconds and then fails (1,093 failures in the live error log). |
| 2 | On one Arista switch: create a read-only eAPI user (`role network-operator`), enable `management api http-commands`, and share the switch's management IP | Network | Needed to build and test switch monitoring |
| 3 | Export from EasyDCIM: **Sector 80 servers** (Devices → Servers, Location = Sec80) and **network devices** | Webyne | Input for the Sector 80 inventory requested by the CTO |
| 4 | Confirm that the location "WDC-80" in IronWatch is the Sector 80 data center | Webyne | Servers are imported into the correct location |
| 5 | Approve pushing the 46 unpublished commits to GitHub | Webyne | The source code currently exists only on the development laptop and the server |

## B. Security — first day

| # | Task | Owner |
|---|------|-------|
| 6 | SSH hardening on the server: key-only login, no root login, fail2ban, firewall (SSH from office IPs only; close ports 8080 and 9443). Development provides the exact commands. | Development writes, Webyne runs (needs administrator rights) |
| 7 | Setting to require 2-step sign-in for owners and administrators | Development |
| 8 | Attack alerts to Telegram / WhatsApp: IP blocked, administrator sign-in from a new IP, API key used from an unknown address | Development |
| 9 | Alert when IronWatch itself is down (external check every 5 minutes) | Development |
| 10 | Vulnerability scan of npm packages and Docker images, plus a security review of all recent code | Development |
| 11 | Enable IP filtering on the Dell R620 iDRAC (163.227.190.230) so only the IronWatch server can reach it | Network |
| 12 | Turn on 2-step sign-in for administrator accounts (Settings → My account) | Webyne |

## C. CTO request: complete Sector 80 inventory

| # | Task | Owner |
|---|------|-------|
| 13 | Convert the EasyDCIM export into the IronWatch import format | Development |
| 14 | Import via Assets → Import and enter the BMC username/password once (a read-only BMC account is sufficient) | Webyne |
| 15 | Run Inventory → Sync all; list any servers that fail, with the reason | Development |
| 16 | Excel reports (servers, memory, storage, asset register) and the rack view, delivered to the CTO | Development → Webyne |

## D. Performance — why the software feels slow

Finding: **the server is almost idle** — load average 0.02, 13 GB of 16 GB RAM free, database 85 MB, IronWatch responds in 8–18 ms. The slowness does not come from the hardware:
- A BMC that cannot be reached (10.12.14.203) makes each request wait 24 seconds before failing.
- The Dell iDRAC7 itself is slow (15–40 seconds per reading).

| # | Task | Owner |
|---|------|-------|
| 17 | When a BMC cannot be reached, fail within 2–3 seconds with a clear message ("the agent's machine has no network card on this network") instead of waiting 24 seconds | Development |
| 18 | Circuit breaker: pause live calls for 2 minutes to a BMC that keeps failing, and show the last known data immediately | Development |
| 19 | Pages show saved data immediately and fetch new BMC readings in the background (power, sensors, hardware) | Development |
| 20 | Power on/off confirms "sent" immediately; the result updates live | Development |
| 21 | Live updates over WebSocket (no page refresh needed) | Development |

## E. Proposed add-ons

1. **Switch monitoring (Arista eAPI):** port status, which server is on which port (LLDP), per-port traffic and monthly TB, temperature, fans, power supplies
2. **Bandwidth billing:** traffic per customer, 95th percentile
3. **EasyDCIM import:** 189 devices, 273 clients and their orders in one step (requires an EasyDCIM API key)
4. **OS reinstall** through virtual media (Ubuntu, Rocky, Windows, Proxmox), also available to customers from the portal
5. **PDU power monitoring** (APC / Raritan over SNMP)
6. **Maintenance windows:** alerts paused during planned work
7. **Early warning of disk failure** (SMART / predictive failure)
8. **Firmware update scheduler** (overnight, one server at a time)
9. **Two-person approval:** powering off a critical server requires a second administrator
10. **Customer portal extras:** bandwidth graphs, rescue mode, reinstall, reverse DNS
11. **Public status page** for customers
12. **Mobile app (PWA) with push alerts**
13. **AI assistant:** answer questions such as "Which Sector 80 servers have a disk about to fail?" directly from IronWatch data

## F. Advanced UI features

1. **NOC wall mode:** full-screen view for a TV, rotating through locations, alerts and power
2. **Data center floor map:** 2D/3D layout of racks with temperature and power heatmaps
3. **Network topology map:** switch → port → server, built automatically from LLDP
4. **Live sparklines:** small live power / temperature graphs next to each server
5. **Real-time everywhere:** instant updates over WebSocket, skeleton loaders, optimistic actions
6. **Keyboard shortcuts** and actions in the command palette (e.g. "power off GPU-07")
7. **Notification center:** all alerts and jobs in one place
8. **Bulk actions:** select 50 servers and sync, tag or rotate passwords at once

## G. Hosting recommendation

The current server (8 vCPU, 16 GB RAM, 394 GB disk) is **more than sufficient**: IronWatch uses about 5% CPU and 3 GB RAM. A larger server would not make IronWatch faster (see section D).

**Recommendation:** rather than buying a new server, run IronWatch on a **dedicated VM inside Webyne's own Sector 80 data center**:
- Direct access to the BMC network (removes today's network adapter issue)
- Lowest latency to the BMCs
- Separate from SecureEndpoint, which is better for security

VM specification for roughly 200–500 servers:

| Item | Specification |
|------|---------------|
| CPU | 8 vCPU |
| Memory | 32 GB |
| Storage | 2 × 500 GB NVMe (RAID 1) |
| Network | 2 NICs: public / management and BMC VLAN |
| OS | Ubuntu 24.04 LTS |

Beyond 1,000 servers: 16 vCPU, 64 GB RAM, and the database on its own VM.

In addition, a **small second server or cloud storage in a different location** for off-site backups and external monitoring.

## H. High-end UI design (chosen direction: a mix of three styles)

| Area | Style | What it includes |
|------|-------|------------------|
| Everyday pages (Assets, Orders, Customers, Settings) | **Premium, clean** | Smooth animations, soft glass panels, depth and shadows, large clear typography, skeleton loading |
| Dashboard and NOC wall (TV) | **Holographic / sci-fi** | Neon glow, animated grid background, glass panels, live data streams, radar-style scanning, glowing live charts, pulsing alerts |
| Locations | **3D data center** | Real 3D racks built with Three.js that can be rotated; each server lit like an LED (green = online, red = down); temperature / power heatmap; click a server to open it |

Delivery steps (one at a time, each deployed live):
1. Design system: colours, glow, glass and animation rules defined once and applied across the whole application
2. Holographic dashboard and NOC wall mode for a TV
3. 3D data center view in Locations (switchable between 2D and 3D rack views)
4. Premium clean styling for all remaining pages
5. Performance safeguards: 3D loads only where needed, with an automatic lighter mode on older or low-power laptops

## I. Backup server (all IronWatch data in one place)

**Today:** the database is backed up once a day and kept for 14 days **on the same server**. If the server is lost, the backups are lost with it.

**What will be backed up:**
- Database (servers, customers, orders, IP management, password vault, audit log) — **every 6 hours**
- KVM screen recordings, uploads, nginx and certificate configuration — daily
- Secrets in `.env`, above all **ENCRYPTION_KEY** — without it the BMC passwords in the vault cannot be decrypted. A copy must also be kept offline in a password manager.

**How (secure design):**
- The backup server sits in **a different data center** (e.g. Mumbai or Chennai), not in IronWatch's own data center
- **restic**: encrypted and deduplicated, only changed data is transferred
- **Append-only:** IronWatch can *send* backups but cannot *delete* them, so backups stay safe even if IronWatch is compromised (ransomware, intruder)
- Retention: 7 daily, 4 weekly, 12 monthly
- **Automatic monthly restore test** on the backup server to prove the data is usable

**Outcome:** at most 6 hours of data can be lost; IronWatch can be rebuilt on a new server in about 30 minutes.

**Backup server specification:**

| Item | Specification |
|------|---------------|
| CPU | 2 vCPU |
| Memory | 4 GB |
| Storage | 1 TB (RAID 1) |
| OS | Ubuntu 24.04, SSH key login only |
| Location | Another Webyne data center (Mumbai / Chennai) — or cloud storage (Backblaze B2 / AWS S3 Mumbai) |

| # | Task | Owner |
|---|------|-------|
| 22 | Provide a backup VM in another data center (IP and SSH access) | Webyne / Network |
| 23 | Set up restic with append-only backups on a 6-hour schedule | Development |
| 24 | Show "last successful backup" on the Tools page and alert if it is older than 26 hours | Development |
| 25 | Automatic monthly restore test and a written restore guide | Development |
| 26 | Store ENCRYPTION_KEY and other secrets offline in a password manager | Webyne |
