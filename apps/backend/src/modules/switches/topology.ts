import { shortName, SwitchPort } from './arista';

export interface MapSwitch {
  id: string;
  hostname: string | null;
  status: string;
  model: string | null;
  datacenter: string | null;
  rack: string | null;
  collectedAt: Date | null;
  error: string | null;
  ports: SwitchPort[];
}

export interface MapLink {
  switchId: string;
  port: string;
  /** IronWatch server or switch at the other end */
  targetId: string;
  targetPort: string | null;
  status: SwitchPort['status'] | null;
  speedMbps: number | null;
  vlan: number | null;
  inBps: number | null;
  outBps: number | null;
  /** lldp = seen live on the switch, recorded = entered in IronWatch, both = they agree */
  source: 'lldp' | 'recorded' | 'both';
  /** Recorded cabling says another device is on this port than the switch sees */
  mismatch?: { recordedId: string | null; seenId: string | null };
}

export interface UnknownNeighbor {
  switchId: string;
  port: string;
  systemName: string | null;
  chassisId: string | null;
  neighborPort: string | null;
}

/** Ethernet12/1, Et12/1 and "ethernet 12/1" are the same port. */
export const normPort = (p: string | null | undefined) =>
  (p ?? '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/^ethernet/, 'et')
    .replace(/^management/, 'ma');

/**
 * Network map: links from LLDP on the switches (servers matched by MAC or name; other switches by name) merged with
 * the cabling recorded in IronWatch (Add device → switch port). LLDP neighbours that are no IronWatch device are listed
 * separately so they can be added.
 */
export function buildTopology(
  switches: MapSwitch[],
  recorded: Array<{ assetId: string; targetId: string; port: string; localPort: string | null }>,
) {
  const switchByName = new Map<string, string>();
  for (const s of switches) if (shortName(s.hostname)) switchByName.set(shortName(s.hostname), s.id);

  const links = new Map<string, MapLink>();
  const unknown: UnknownNeighbor[] = [];
  const portsOf = new Map<string, Map<string, SwitchPort>>();

  for (const s of switches) {
    const ports = new Map<string, SwitchPort>();
    portsOf.set(s.id, ports);
    for (const p of s.ports) {
      ports.set(normPort(p.name), p);
      if (!p.neighbor) continue;
      const peerSwitch = switchByName.get(shortName(p.neighbor.systemName));
      const targetId = p.neighbor.assetId ?? (peerSwitch && peerSwitch !== s.id ? peerSwitch : null);
      if (!targetId) {
        unknown.push({ switchId: s.id, port: p.name, systemName: p.neighbor.systemName, chassisId: p.neighbor.chassisId, neighborPort: p.neighbor.port });
        continue;
      }
      links.set(`${s.id}|${normPort(p.name)}`, {
        switchId: s.id,
        port: p.name,
        targetId,
        targetPort: p.neighbor.port,
        status: p.status,
        speedMbps: p.speedMbps,
        vlan: p.vlan,
        inBps: p.inBps,
        outBps: p.outBps,
        source: 'lldp',
      });
    }
  }

  for (const r of recorded) {
    const key = `${r.targetId}|${normPort(r.port)}`;
    const seen = links.get(key);
    if (seen) {
      if (seen.targetId === r.assetId) seen.source = 'both';
      else seen.mismatch = { recordedId: r.assetId, seenId: seen.targetId };
      continue;
    }
    // Only the switch's LLDP knows what is really there; a port that is down or has no LLDP partner keeps the record
    const p = portsOf.get(r.targetId)?.get(normPort(r.port));
    links.set(key, {
      switchId: r.targetId,
      port: p?.name ?? r.port,
      targetId: r.assetId,
      targetPort: r.localPort,
      status: p?.status ?? null,
      speedMbps: p?.speedMbps ?? null,
      vlan: p?.vlan ?? null,
      inBps: p?.inBps ?? null,
      outBps: p?.outBps ?? null,
      source: 'recorded',
    });
  }

  // A link between two switches is seen from both ends; keep one
  const out: MapLink[] = [];
  const pairs = new Set<string>();
  const isSwitch = new Set(switches.map((s) => s.id));
  for (const l of links.values()) {
    if (isSwitch.has(l.targetId)) {
      const pair = [l.switchId, normPort(l.port), l.targetId, normPort(l.targetPort)];
      const back = `${pair[2]}|${pair[3]}|${pair[0]}|${pair[1]}`;
      if (pairs.has(back)) continue;
      pairs.add(pair.join('|'));
    }
    out.push(l);
  }
  return { links: out, unknown };
}
