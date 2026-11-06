# Network auto-discovery: Phase 0 audit and plan

Audit of the existing Webyne IronWatch code against the "Network Auto-Discovery, DC Agent & Infrastructure Asset
Intelligence" specification, dated 2026-11-06. It says what is already there, what is missing, where the risks are,
and in which order the rest is built. Nothing in production was changed to write it.

## 1. What IronWatch is today

| Layer | Found |
|---|---|
| Monorepo | `apps/backend` (NestJS 12, TypeScript, Prisma 6 on PostgreSQL 16, BullMQ on Redis), `apps/frontend` (Next.js 16, React 18, TanStack Query, Tailwind), `apps/mobile` (Flutter), `apps/backend/agent/ironwatch-agent.mjs` (the DC agent, one Node.js 22 file, no dependencies) |
| Size | 41 backend modules, 66 Prisma models, 23 migrations, 63 backend test files (jest, ESM runner via `npm test -- <paths>`) |
| Deploy | Docker Compose on the VPS (`infrastructure/docker`), nginx in front, backend entrypoint runs `prisma migrate deploy`, DB backups by a sidecar; rollback = the `:prev` image tags + the dump taken before each deploy |
| Multi-tenancy | Every table carries `organizationId`; `OrganizationMember.role` (OWNER / ADMIN / MEMBER / VIEWER / CUSTOMER) enforced by `@Roles` and `AccessService` (customer users see only their servers) |
| Security already in place | JWT + API keys with rate limiting (`ThrottlerModule`), audit log (`AuditService`, every BMC operation with user / IP / path), credentials encrypted at rest (`EncryptionUtil`, AES; types IPMI, REDFISH, SSH, SNMP_V1/V2C/V3, EAPI, VMWARE, PROXMOX), Swagger at `/docs` |

## 2. Specification section by section: have / missing

| Spec section | Already in IronWatch | Missing or different |
|---|---|---|
| 2 Network pools | `Subnet` (IPAM): CIDR validated (`ipv4.ts`), overlap refused, name, VLAN, gateway, purpose, location, notes; address grid, allocations, conflicts, ARP neighbours ("On the network") | Assigned agent is derived (the agent whose `ALLOW_NETWORKS` hold the block) rather than stored; discovery profile / schedule / enabled flag were missing → **added in Phase 1** (`scanEnabled`, `scanEveryHours`, `autoImport`, `lastScanAt`) |
| 3 DC agent | Outbound WSS to `/agent/ws`; token shown once, stored as SHA-256; `ALLOW_NETWORKS` / `ALLOW_PORTS` enforced in the agent; heartbeat 30 s both ways, reconnect with backoff, one connection per agent, rotate / delete kicks it; relays TCP (Redfish, VNC, eAPI) and UDP (IPMI, agent 1.2+); reports version, hostname, networks, ports, ARP cache (1.3+); audit of connect / disconnect / reject; `docs/DC-AGENTS.md` | Not mTLS (token over TLS); no short-lived enrollment token (the token is long-lived until rotated); no CPU / memory / uptime reporting; no offline result queue (the agent never stores results: IronWatch runs the scan *through* the agent, so nothing is lost when the link drops, the job fails and is retried); agent update = replace the file and restart (on the VPS it is a bind mount) |
| 4 Discovery engine | `DiscoveryJob` / `DiscoveryResult`, CIDR expansion (max /20 direct, /22 through an agent), ICMP + TCP probes + RMCP ping + reverse DNS (direct), TCP probes + Redfish service root (through an agent), vendor / product from `/redfish/v1`, bounded concurrency (32 direct / 16 via agent), conservative timeouts | Classification was "Redfish → BMC, port 22 → SERVER" → **replaced in Phase 1** by `classify()` with confidence + evidence (443 / 22 alone = unknown); IPMI through the agent → **added** (UDP relay); no MAC / OUI (ARP neighbours give the MAC where the agent or a switch sees it; no OUI table yet); no SNMP; no service fingerprints beyond Redfish |
| 5 Port discovery | Open TCP ports stored per result (`openPorts`, `protocols`) | No `NetworkService` table with state Open / Closed / Filtered and timestamps; through an agent only the agent's `ALLOW_PORTS` are probed (today 443, 623, 5900–5902 on the VPS agent: 22 / 80 need adding there) |
| 6 BMC detection | Redfish service root read on 443; RMCP on 623; full enrichment with stored credentials: hardware inventory (CPU, DIMMs, drives, GPUs, PSUs, firmware), sensors, SEL, power; TLS not inspected | iDRAC / iLO / Supermicro / OpenBMC named from the service root (Phase 1); TLS-certificate and SNMP evidence not read; "verified" = IronWatch has logged in and read the BMC (status leaves UNKNOWN), there is no separate verification flag |
| 7 Switch port mapping | Arista eAPI every 5 min: ports, LLDP neighbours matched to servers by MAC / name, traffic, environment, topology map (`modules/switches`, `topology.ts`); ARP table from the switch (Phase 1 of IPAM work) | Only Arista; no SNMP (no SNMP library in the project, `snmp` credential types exist but nothing uses them), no CDP, no bridge FDB / MAC table, no manual correction of links, no link-change history |
| 8 Automatic inventory | `Asset` has hostname, IP, BMC IP, MAC, vendor, model, serial, type, status, datacenter / rack / position, tags, notes, `discoveredAt`, `lastSeenAt`, custom fields; import links to an existing asset by IP (no duplicates); hardware revisions keep history | Auto-create was manual (Import button) → **automatic for managed blocks in Phase 1** (tag `discovered`, evidence in notes) for devices that identified themselves (high / medium confidence); a host answering only on 443 / 22 stays in the scan results as unknown, for a person to import (the first live scan of 10.12.12.0/24 would otherwise have added 42 unknown HTTPS hosts as servers); no "discovery confidence" column; asset states are ONLINE / OFFLINE / DEGRADED / CRITICAL / MAINTENANCE / UNKNOWN, not the spec's Discovered → Verified ladder; several IPs per asset not modelled (one IP + one BMC IP); DHCP changes not tracked |
| 9 Server ↔ BMC relationship | One asset carries both the host IP and the BMC address (that is how every server in the fleet is set up today) | A BMC as its own asset linked to a server is not modelled; `parentId` / `children` exist (blade chassis) and could carry it |
| 10 Manual enrichment | Edit page for every asset field, custom fields, tags, notes | No "discovered vs confirmed" marking per field; a person's edits are never overwritten by discovery (discovery only *creates* and links) |
| 11 Redfish / IPMI / SNMP | Redfish and IPMI read-only with stored credentials; graceful per-section errors | SNMP not used |
| 12 UI | Pages: IP addresses (pools), Discovery (jobs + results + import), DC agents, Servers (inventory with hardware tab), Switch ports, Network map, Notification center, Audit | Spec's 15 pages are mostly views of the same data; missing: Unknown devices list, Network port inventory, BMC inventory as a filter, discovery dashboard widgets |
| 13 Scheduling | Manual run, cancel, progress, per-agent scans; `scheduleCron` fields existed but nothing ran them | Periodic scans → **Phase 1** (per block, every N hours, "Scan now", stuck-job recovery); pause = `scanEnabled` off; retry = the next interval |
| 14 API / DB | Prisma migrations preserve data; pagination, validation (`class-validator`), RBAC, audit, rate limit | New tables are added only where a view needs them (see plan); the spec's 13 entities map onto existing ones where possible |
| 15 Security | Scans only inside a block a person added; private blocks only through an agent whose `ALLOW_NETWORKS` hold them; no command execution over the control plane (the agent understands `open`, `probe`, `close`, `arp` only); credentials encrypted; cross-tenant access blocked by `organizationId` everywhere | mTLS and signed agent configuration are not there |
| 16 Tests | 63 spec files; fake DC agent in `agent-tunnel.service.spec.ts` (relay, probe, UDP, ARP) | Added in Phase 1: classification, auto-scan scheduling, auto-import; still to write: port states, SNMP / LLDP parsing, dedupe across DHCP changes |

## 3. Risks and constraints

1. **An agent sees only its own L2 / routed networks.** On the VPS, `10.12.0.0/16` is directly attached, so ARP and scans work; a VLAN the agent host cannot route to cannot be discovered by adding a CIDR (the spec says the same).
2. **Agent `ALLOW_PORTS` limits service detection.** The live agent allows 443, 623, 5900–5902; SSH / HTTP evidence needs 22 / 80 added to its `agent.env`, SNMP needs 161.
3. **BMC load.** AMI MegaRAC answers 403 to bursts; scans stay at 16 parallel hosts through an agent and ask the service root only once per host.
4. **Large blocks.** Through an agent at most a /22 per job; a /16 block is scanned as the agent's networks inside it (today `10.12.12.0/24` and `10.12.14.0/24`). A public block larger than /22 must be split.
5. **Classification honesty.** Without a management service answering, a host stays *Unknown* (low confidence). Switch / router / firewall identification needs SNMP `sysDescr` / `sysObjectID`, which needs communities or SNMPv3 users from the customer.
6. **Migrations.** Additive only (new columns with defaults, new tables); every migration so far is reversible by dropping what it added.
7. **Notifications.** A scan that finds new devices sends one notice to the organization's alert channels (Telegram / Slack / e-mail / push); the first scan of an existing block adds nothing because every answering host already is a server.

## 4. Plan

| Phase | Content | State |
|---|---|---|
| 0 | This audit | done |
| 1 | Block scan settings (`scanEnabled`, `scanEveryHours`, `autoImport`), scheduler every 10 min, "Scan now", IPMI + more ports through the agent, `classify()` with confidence / evidence, automatic import as `discovered` assets with evidence, one notice per scan with new devices, "auto" marker on scans, tests | done, commit after 2026-11-06 (not deployed until the user says so) |
| 2 | Agent: report uptime / CPU / memory in `hello` and heartbeat, short-lived enrollment token (token exchanged once for the long one), version shown with "update available" on the agents page | next |
| 3 | `NetworkService` table (address, port, protocol, state, first / last seen) filled by every scan; Unknown-devices page; discovery dashboard widgets; OUI vendor from MAC for ARP neighbours | after 2 |
| 4 | BMC verification: TLS certificate subject / issuer as evidence; "verified" once IronWatch logged in; BMC inventory as a Servers filter | after 3 |
| 5 | SNMP (needs an SNMP library and the customer's communities / v3 users): `sysDescr` / `sysObjectID` for switch / router / firewall classification, LLDP-MIB and CDP neighbours, bridge FDB → MAC-to-port for non-Arista switches, link-change history, manual correction of a link | after 4, blocked on SNMP access details |
| 6 | Asset enrichment marks: per-field "discovered / confirmed", several IPs per asset, DHCP change tracking, optional BMC-as-own-asset link | after 5 |
| 7 | Hardening: scan rate caps per agent, documentation (`DC-AGENTS.md`, this file), lab discovery evidence, rollback notes | with each deploy |

Every phase is deployed only on the user's "deploy karo", with a database backup and the `:prev` image tags for rollback.
