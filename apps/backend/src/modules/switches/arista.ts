/** Turning Arista eAPI answers (JSON output of EOS "show" commands) into IronWatch's switch view. */

export interface SwitchPort {
  name: string;
  description: string | null;
  /** up | down | disabled | error */
  status: 'up' | 'down' | 'disabled' | 'error';
  speedMbps: number | null;
  vlan: number | null;
  mode: string | null;
  inBps: number | null;
  outBps: number | null;
  neighbor: { systemName: string | null; port: string | null; chassisId: string | null; assetId?: string | null; hostname?: string | null } | null;
}

export interface SwitchSystem {
  model: string | null;
  serial: string | null;
  eos: string | null;
  uptimeSec: number | null;
  macAddress: string | null;
}

export interface SwitchEnvironment {
  temperatures: Array<{ name: string; celsius: number | null; limit: number | null; ok: boolean }>;
  fans: Array<{ name: string; status: string; speedPct: number | null; ok: boolean }>;
  powerSupplies: Array<{ name: string; model: string | null; status: string; watts: number | null; ok: boolean }>;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {});
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Ethernet1, Ethernet2/1, Ethernet10 … in the order a person counts them; Management and Port-Channels last. */
export function portOrder(a: string, b: string) {
  const rank = (n: string) => (/^Ethernet/i.test(n) ? 0 : /^Port-Channel/i.test(n) ? 1 : 2);
  const nums = (n: string) => (n.match(/\d+/g) ?? []).map(Number);
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  const na = nums(a);
  const nb = nums(b);
  for (let i = 0; i < Math.max(na.length, nb.length); i++) {
    const d = (na[i] ?? -1) - (nb[i] ?? -1);
    if (d) return d;
  }
  return a.localeCompare(b);
}

export function parseSystem(version: unknown): SwitchSystem {
  const v = obj(version);
  const boot = num(v.bootupTimestamp);
  return {
    model: str(v.modelName),
    serial: str(v.serialNumber),
    eos: str(v.version),
    uptimeSec: num(v.uptime) ?? (boot ? Math.round(Date.now() / 1000 - boot) : null),
    macAddress: str(v.systemMacAddress),
  };
}

const STATUS: Record<string, SwitchPort['status']> = { connected: 'up', notconnect: 'down', disabled: 'disabled', errdisabled: 'error' };

export function parsePorts(status: unknown, rates: unknown, lldp: unknown): SwitchPort[] {
  const statuses = obj(obj(status).interfaceStatuses);
  const rateMap = obj(obj(rates).interfaces);
  const neighbors = obj(obj(lldp).lldpNeighbors);
  const names = new Set([...Object.keys(statuses), ...Object.keys(rateMap)]);
  const ports: SwitchPort[] = [];
  for (const name of names) {
    const s = obj(statuses[name]);
    const r = obj(rateMap[name]);
    const vlanInfo = obj(s.vlanInformation);
    const bw = num(s.bandwidth);
    const n = (obj(neighbors[name]).lldpNeighborInfo as unknown[] | undefined)?.[0];
    const ni = obj(n);
    const nIface = obj(ni.neighborInterfaceInfo);
    ports.push({
      name,
      description: str(s.description) ?? str(r.description),
      status: STATUS[String(s.linkStatus ?? '')] ?? (String(s.linkStatus ?? '').startsWith('err') ? 'error' : 'down'),
      speedMbps: bw ? Math.round(bw / 1e6) : null,
      vlan: num(vlanInfo.vlanId),
      mode: str(vlanInfo.interfaceMode) ?? str(vlanInfo.interfaceForwardingModel),
      inBps: num(r.inBpsRate),
      outBps: num(r.outBpsRate),
      neighbor: n
        ? {
            systemName: str(ni.systemName),
            port: str(nIface.interfaceId) ?? str(nIface.interfaceDescription) ?? str(ni.neighborInterface),
            chassisId: str(ni.chassisId),
          }
        : null,
    });
  }
  return ports.sort((a, b) => portOrder(a.name, b.name));
}

const okWord = (s: unknown) => /^(ok|on|good|normal|powerok)$/i.test(String(s ?? ''));

export function parseEnvironment(temperature: unknown, cooling: unknown, power: unknown): SwitchEnvironment {
  const t = obj(temperature);
  const temps: SwitchEnvironment['temperatures'] = [];
  const addTemps = (list: unknown) => {
    for (const x of (Array.isArray(list) ? list : []) as unknown[]) {
      const s = obj(x);
      const c = num(s.currentTemperature);
      const limit = num(s.overheatThreshold) ?? num(s.criticalThreshold);
      temps.push({ name: str(s.description) ?? str(s.name) ?? 'Sensor', celsius: c, limit, ok: !(s.inAlertState === true) && (c === null || limit === null || c < limit) && String(s.hwStatus ?? 'ok') === 'ok' });
    }
  };
  addTemps(t.tempSensors);
  for (const slot of [...((t.powerSupplySlots as unknown[]) ?? []), ...((t.cardSlots as unknown[]) ?? [])]) addTemps(obj(slot).tempSensors);

  const fans: SwitchEnvironment['fans'] = [];
  const c = obj(cooling);
  for (const tray of [...((c.fanTraySlots as unknown[]) ?? []), ...((c.powerSupplySlots as unknown[]) ?? [])]) {
    for (const f of (obj(tray).fans as unknown[]) ?? []) {
      const fan = obj(f);
      fans.push({ name: str(fan.label) ?? 'Fan', status: String(fan.status ?? 'unknown'), speedPct: num(fan.actualSpeed), ok: okWord(fan.status) });
    }
  }

  const psus: SwitchEnvironment['powerSupplies'] = [];
  for (const [slot, raw] of Object.entries(obj(obj(power).powerSupplies))) {
    const p = obj(raw);
    psus.push({ name: `PSU ${slot}`, model: str(p.modelName), status: String(p.state ?? 'unknown'), watts: num(p.outputPower), ok: okWord(p.state) });
  }
  return { temperatures: temps, fans, powerSupplies: psus };
}

const mac = (m: string | null | undefined) => (m ?? '').toLowerCase().replace(/[^0-9a-f]/g, '');
export const shortName = (n: string | null | undefined) => (n ?? '').toLowerCase().split('.')[0].trim();

/**
 * Links each LLDP neighbour to a server in IronWatch: by MAC address (the server's own, or one of its network
 * cards from the hardware inventory), else by host name.
 */
export function matchNeighbors(ports: SwitchPort[], servers: Array<{ id: string; hostname: string | null; macs: string[] }>) {
  const byMac = new Map<string, { id: string; hostname: string | null }>();
  const byName = new Map<string, { id: string; hostname: string | null }>();
  for (const s of servers) {
    for (const m of s.macs) if (mac(m)) byMac.set(mac(m), s);
    if (shortName(s.hostname)) byName.set(shortName(s.hostname), s);
  }
  for (const p of ports) {
    if (!p.neighbor) continue;
    const hit = byMac.get(mac(p.neighbor.chassisId)) ?? byName.get(shortName(p.neighbor.systemName));
    if (hit) {
      p.neighbor.assetId = hit.id;
      p.neighbor.hostname = hit.hostname;
    }
  }
  return ports;
}
