# BMC / IPMI / Redfish configuration

IronWatch talks to each server's BMC (Dell iDRAC, HPE iLO, Supermicro, Lenovo XCC, OpenBMC, …).
Everything shown under a server comes from that BMC; nothing is invented. Fields the BMC does
not report stay empty.

## How IronWatch reaches a BMC

| BMC address | Path | Needs |
|---|---|---|
| Public IP (e.g. `103.x.x.x`) | VPS → BMC directly | BMC allows HTTPS (443) from the VPS IP. Exposing a BMC to the internet is risky; restrict it to the VPS IP in the DC firewall. |
| Private IP (`10.x`, `172.16-31.x`, `192.168.x`) | VPS ← DC agent → BMC | One [DC agent](../DC-AGENTS.md) in that data center; choose it under **Reached via** on the server. |

## Protocols

| Protocol | Port | Used for | Through a DC agent |
|---|---|---|---|
| **Redfish** (recommended) | TCP 443 | Health, sensors (temperature, fans, voltages, power), hardware inventory, event log (SEL), power on/off/reset, BMC login history | Yes |
| IPMI over LAN | UDP 623 | Sensors, SEL, power (older BMCs) | No (UDP); use Redfish |
| VNC (KVM) | TCP 5900/5901 | HTML5 console (Supermicro, ASRock Rack, OpenBMC) | Yes |

Dell iDRAC and HPE iLO do not offer plain VNC; use **Open BMC Web UI** for their console.

## Adding a server

1. **Assets → Add Asset**: hostname, IP, **IPMI/BMC Address**, type (iDRAC / iLO / BMC …),
   **Reached via** (direct or DC agent).
2. Open the server → **Credentials** → add a **REDFISH** credential (BMC user + password, port 443).
   Add an **IPMI** credential too only for BMCs without Redfish. Passwords are stored encrypted.
3. Use a dedicated BMC account with the *Operator* role (power control, read logs) instead of
   the BMC administrator.
4. Within one monitoring cycle (`MONITORING_INTERVAL_SECONDS`, default 5 minutes) the status turns
   Online/Degraded and sensors appear. **Hardware** tab → **Refresh** reads the inventory immediately.

## Vendor notes

| Vendor | Redfish | Notes |
|---|---|---|
| Dell iDRAC 8/9 | Firmware 2.40+ / any | Enable *Redfish* under iDRAC Settings → Services. Systems/Chassis IDs like `System.Embedded.1` are discovered automatically. |
| HPE iLO 4 (2.30+), 5, 6, 7 | Yes | iLO 4 has a reduced inventory. |
| Supermicro X10+ | Yes | Some boards need the *Redfish* license for full inventory; VNC KVM on 5900. |
| Lenovo XCC | Yes | |
| OpenBMC | Yes | VNC KVM on 5900. |

## Checking a BMC from the VPS

```bash
# Reachable on HTTPS? (direct BMCs only)
docker compose exec backend curl -sk -o /dev/null -w '%{http_code}\n' https://<BMC IP>/redfish/v1/
# 200 or 401 = Redfish answers; 000 = no route / firewall
```

For servers behind a DC agent, the **DC Agents** page shows whether the agent is online. A server
error such as *"… is not in this agent's ALLOW_NETWORKS"* means the agent's allowed networks
must include that BMC IP.
