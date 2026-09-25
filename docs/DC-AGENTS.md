# DC Agents: private BMC networks in any data center

Your BMCs (iDRAC, iLO and others) sit on private management networks such as `10.12.12.0/24` inside
Yotta, CtrlS, NTT, Iron Mountain and other data centers. IronWatch cannot route to those addresses
from outside. A **DC agent** fixes that without a VPN:

```
 You (laptop/phone, anywhere)          IronWatch server (public HTTPS)            Data center
 ───────────────────────────  HTTPS →  ─────────────────────────────  ← WSS ──  DC agent ── 10.12.12.x BMCs
                                                                   (agent dials out; no inbound port)
```

- One small program per data center (or per isolated BMC network). It needs Node.js 22+, nothing else.
- It **connects out** to IronWatch on port 443, so you need no port forwarding and no firewall change in the DC.
- It opens TCP connections only to the networks you give it in `ALLOW_NETWORKS`.
- TLS to the BMC is end-to-end. IronWatch talks HTTPS to the BMC through the agent, and the agent only sees encrypted bytes.

## Before you start

IronWatch must run where the agents can reach it, on a **public HTTPS address** such as
`https://ironwatch.webyne.com`: a cloud VM, or a server in one DC with a public IP. A laptop on
`localhost` works only for agents on the same machine.

## Adding a data center

1. Open **DC Agents**, then **Add agent**. Name it after the site, e.g. `Yotta NM1 Mumbai`.
2. Enter the IronWatch address and the BMC networks of that DC (e.g. `10.12.12.0/24,10.11.12.0/24`).
3. Copy the command for Linux (systemd), Docker or Windows. Run it on any machine in the DC that can
   reach the BMCs: a small VM, a jump host or a spare server.
4. The agent turns green within a few seconds and lists its networks.
5. Add servers as usual. When the BMC address falls inside an agent's networks, **Reached via** picks
   that agent automatically. You can change it later on the server's Overview tab.

The token is shown only once. If you lose it, click **New token**. The running agent then disconnects
until you restart it with the new token.

## What works through an agent

| Works | Needs a direct route to the BMC |
|---|---|
| Power on/off/cycle (Redfish) | IPMI-over-LAN (UDP 623) |
| Sensors, health, reachability | Network discovery scans |
| Hardware inventory (CPU, DIMMs, drives, NICs, PSUs, firmware) | Virtual media (the BMC fetches the ISO from IronWatch) |
| BMC login history / attack detection | Firmware upload |
| KVM console (VNC) | |

Give servers behind an agent a **Redfish** credential. Every modern iDRAC, iLO and OpenBMC supports it.

## Running it by hand

```bash
IRONWATCH_URL=https://ironwatch.webyne.com \
AGENT_TOKEN=iwa_... \
ALLOW_NETWORKS=10.12.12.0/24,10.11.12.0/24 \
node ironwatch-agent.mjs
```

`AGENT_INSECURE_TLS=1` accepts a self-signed certificate on IronWatch. The program is served at
`/api/v1/agents/script`, and the source lives in `apps/backend/agent/ironwatch-agent.mjs`.

## Troubleshooting

| Symptom | Cause |
|---|---|
| Agent log: `IronWatch rejected this agent` | Wrong or replaced token. Issue a new token and restart. |
| Agent keeps reconnecting | IronWatch address is wrong or not reachable from the DC. Check with `curl https://…/health`. |
| Server error: `… is not in this agent's ALLOW_NETWORKS` | Add that network to `ALLOW_NETWORKS` and restart the agent. |
| Server error: `The DC agent for this server is offline` | The agent process stopped. On Linux: `systemctl status ironwatch-agent`. |
| Behind nginx: agent never connects | nginx needs the `/agent/ws` WebSocket location (included in `infrastructure/docker/nginx`). |
