# NexusBMC across several data centers

BMC networks are private. Your laptop, the NexusBMC server and each data center are on different networks, so NexusBMC reaches every DC through a small VPN. This guide sets that up once. Adding another DC later takes about 15 minutes.

```
                         Internet (UDP 51820)
   your laptop / phone ──────────┐
   (WireGuard app)               │
                                 ▼
                     ┌───────────────────────┐
                     │  Central hub server   │  NexusBMC (Docker) + WireGuard 10.250.0.1
                     └───────────────────────┘
          ▲            ▲            ▲            ▲             ▲
          │ outbound WireGuard tunnels, started by each DC gateway
   ┌──────┴─────┐ ┌────┴──────┐ ┌───┴───────┐ ┌──┴────────┐ ┌──┴────────┐
   │ NOI-1 gw   │ │ NOI-2 gw  │ │ GGN-1 gw  │ │ ... NCR   │ │ MUM-1 gw  │
   │ 10.250.0.11│ │10.250.0.12│ │10.250.0.13│ │           │ │10.250.0.21│
   └──────┬─────┘ └────┬──────┘ └───┬───────┘ └───────────┘ └──┬────────┘
     BMC VLAN      BMC VLAN      BMC VLAN                     BMC VLAN
   10.12.12.0/24  10.13.12.0/24 10.14.12.0/24                10.20.12.0/24
```

- The **hub** runs NexusBMC and a WireGuard server. It needs a public IP (or one UDP port forwarded to it).
- Each **DC gateway** is any small Linux VM or box with a leg in that DC's BMC network and outbound internet. It dials out to the hub, so nothing is opened inbound at the DC.
- **You** install the WireGuard app on your laptop and phone. On the VPN you open NexusBMC, and you can also reach BMC web pages directly.

## What you need

| Item | Minimum | Notes |
|---|---|---|
| Hub server | 2 vCPU, 4 GB RAM, 40 GB disk, Ubuntu 22.04/24.04 | A cloud VM (for example in Mumbai or Delhi) is easiest. It can also be a server in one DC with UDP 51820 forwarded to it. |
| One gateway per DC | 1 vCPU, 512 MB RAM, Ubuntu/Debian | A VM on an existing host is fine. It needs one interface in the BMC VLAN and outbound internet. |
| BMC ranges | Different per DC | Two DCs must not use the same BMC range. The generator stops if they overlap. |
| Admin devices | WireGuard app | Windows, macOS, Android and iOS. |

## Steps

### 1. Describe your sites

On any machine with Node.js (your laptop is fine):

```bash
cd infrastructure/multisite
cp sites.example.json sites.json
```

Edit `sites.json`:
- `hub.publicEndpoint`: the hub's public IP or DNS name, with port 51820.
- One entry per DC: `code`, `name`, `region`, a unique `tunnelIp` from `10.250.0.0/24`, the gateway's BMC-facing interface (`lanInterface`, often `eth0` or `ens18`) and the DC's BMC networks in `subnets`.
- One entry per admin device in `clients`.

### 2. Generate the VPN configs

```bash
node infrastructure/multisite/generate.mjs
```

It writes `infrastructure/multisite/out/`. That folder holds every private key: keep it private and never commit it. The command also prints the table you enter in NexusBMC in step 5.

### 3. Set up the hub

Copy `out/hub/` to the hub server, then as root:

```bash
sh hub/install.sh
```

Open UDP 51820 in the cloud firewall or security group. Then deploy NexusBMC on the same server (`docs/GO-LIVE.md`, section 1a). In `infrastructure/docker/.env`, set `BIND_IP=10.250.0.1` so NexusBMC is reachable only over the VPN, and put `10.250.0.1` in `TLS_SAN`.

### 4. Set up each DC gateway

Copy `out/sites/<CODE>/` to that DC's gateway, then as root:

```bash
sh install.sh
```

It prints "connected to the hub" when the tunnel is up. From the hub, `ping` a BMC in that DC to confirm the route.

### 5. Add the sites in NexusBMC

Connect your laptop to the VPN: import `out/clients/<your-device>.conf` into the WireGuard app and switch it on. Open `https://10.250.0.1/`, go to **Sites → Add Site**, and enter each DC's code, name, region, BMC networks and gateway tunnel IP from the table in step 2.

Servers whose BMC IP is inside a site's networks join that site automatically, including servers added earlier.

### 6. Add servers

**Assets → Add Asset** with the BMC IP. The **Site** field shows which DC it lands in. Then add the Redfish credential and press **Collect now** (`docs/GO-LIVE.md`, section 3).

## Adding a new data center later (for example Chennai)

1. Add the site to `sites.json` with the next free `tunnelIp` and its BMC networks.
2. Run `node infrastructure/multisite/generate.mjs` again. Existing keys are kept, so other DCs are not affected.
3. Copy the new `out/hub/wg0.conf` to the hub and run `systemctl restart wg-quick@wg0`. The other DCs reconnect within seconds.
4. Set up the new gateway with `out/sites/<CODE>/install.sh`.
5. Re-import your laptop's config from `out/clients/`, because it now includes the new DC's network.
6. **Sites → Add Site** in NexusBMC.

## Day to day

- **Sites page:** every DC with its server counts, open alerts and last answer. If every server of a DC goes offline at the same moment, the card says to check that DC's VPN link first.
- **Alerts** name the DC, for example `gpu-07 [NOI-2] is offline`.
- **Assets → All Sites** filters the server list by DC.

## Limits to know

- **Overlapping BMC ranges** between DCs are not supported by one hub. Ask the DC teams for distinct ranges.
- **Virtual media and firmware updates** need the BMC to download a file from NexusBMC. Across the VPN that works only if the DC router has a route to `10.250.0.0/24` through the gateway's LAN IP. Monitoring, power control, sensors, event logs and KVM work without it.
- The hub is a single point. If it is down, monitoring pauses, and the servers keep running normally.

## Troubleshooting

| Symptom | Check |
|---|---|
| Gateway says "Hub not answering" | UDP 51820 open on the hub firewall and cloud security group; `hub.publicEndpoint` correct. On the hub run `wg show` and look for a recent handshake from that peer. |
| Hub pings the gateway (10.250.0.x) but not the BMCs | `lanInterface` in `sites.json` is the gateway's BMC-facing interface; the gateway itself can ping a BMC. |
| All servers of one DC offline at once | That DC's gateway or its internet link. `systemctl status wg-quick@wg0` on the gateway. |
| Laptop reaches NexusBMC but not a new DC | Re-import the laptop config after regenerating (step 5 above). |
