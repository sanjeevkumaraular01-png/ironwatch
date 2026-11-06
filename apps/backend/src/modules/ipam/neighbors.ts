/**
 * Who answers on the network: IP → MAC pairs read from ARP tables, so a block shows the addresses in use even
 * when no server in IronWatch carries them. Sources: an Arista switch ("show ip arp" over eAPI) and the ARP
 * cache of the machine a DC agent runs on (/proc/net/arp).
 */

export interface NeighborEntry {
  address: string;
  /** aa:bb:cc:dd:ee:ff */
  mac: string;
  /** Switch port / VLAN interface, or the agent host's interface */
  interface: string | null;
  vlan: number | null;
}

/** "001c.73ab.cdef", "00-1C-73-AB-CD-EF", "00:1c:73:ab:cd:ef" → "00:1c:73:ab:cd:ef"; anything else → null */
export function normalizeMac(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const hex = v.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
  if (hex.length !== 12 || hex === '000000000000' || hex === 'ffffffffffff') return null;
  return hex.match(/../g)!.join(':');
}

const isIpv4 = (s: unknown): s is string => typeof s === 'string' && /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(s);

/**
 * Arista EOS "show ip arp" (JSON): { ipV4Neighbors: [{ address, hwAddress, interface: "Vlan100, Ethernet5", age }] }.
 * The physical port is reported after the VLAN interface when the switch knows it.
 */
export function parseAristaArp(result: unknown): NeighborEntry[] {
  const r = result && typeof result === 'object' ? (result as Record<string, unknown>) : {};
  const rows = Array.isArray(r.ipV4Neighbors) ? (r.ipV4Neighbors as Array<Record<string, unknown>>) : [];
  const out: NeighborEntry[] = [];
  for (const n of rows) {
    const mac = normalizeMac(n.hwAddress);
    if (!mac || !isIpv4(n.address)) continue;
    const parts = typeof n.interface === 'string' ? n.interface.split(',').map((s) => s.trim()).filter(Boolean) : [];
    const vlanPart = parts.find((p) => /^Vlan\d+$/i.test(p));
    const port = parts.find((p) => !/^Vlan\d+$/i.test(p)) ?? vlanPart ?? null;
    out.push({ address: n.address, mac, interface: port, vlan: vlanPart ? Number(vlanPart.replace(/\D/g, '')) : null });
  }
  return out;
}

/**
 * Linux /proc/net/arp as the DC agent reads it:
 *   IP address       HW type     Flags       HW address            Mask     Device
 *   10.12.14.1       0x1         0x2         00:1c:73:ab:cd:ef     *        eth0
 * Flags 0x2 = complete; an incomplete entry (0x0) has no MAC and is left out.
 */
export function parseProcArp(text: string): Array<{ ip: string; mac: string; dev: string }> {
  const out: Array<{ ip: string; mac: string; dev: string }> = [];
  for (const line of text.split('\n').slice(1)) {
    const f = line.trim().split(/\s+/);
    if (f.length < 6) continue;
    const [ip, , flags, hw, , dev] = f;
    const mac = normalizeMac(hw);
    if (!mac || !isIpv4(ip) || !(parseInt(flags, 16) & 0x2)) continue;
    out.push({ ip, mac, dev });
  }
  return out;
}

/** What the agent sends back, as neighbour entries */
export function fromAgentArp(rows: Array<{ ip: string; mac: string; dev?: string }>): NeighborEntry[] {
  const out: NeighborEntry[] = [];
  for (const r of rows) {
    const mac = normalizeMac(r.mac);
    if (mac && isIpv4(r.ip)) out.push({ address: r.ip, mac, interface: r.dev ?? null, vlan: null });
  }
  return out;
}
