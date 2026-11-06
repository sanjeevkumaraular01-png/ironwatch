import type { AssetType } from '@prisma/client';

/** What a scan learned about one address. */
export interface HostEvidence {
  /** /redfish/v1 answered (service root) */
  redfish?: { vendor?: string | null; model?: string | null } | null;
  /** RMCP presence ping on UDP 623 answered */
  ipmi: boolean;
  openPorts: number[];
  /** Reverse DNS name */
  hostname?: string | null;
}

export interface Classification {
  type: AssetType;
  /** The controller family a person recognises: iDRAC, iLO, XCC, Supermicro BMC, OpenBMC, IPMI BMC … */
  family: string | null;
  vendor: string | null;
  model: string | null;
  /** high: a management service identified itself; medium: one protocol answered; low: only ports are open */
  confidence: 'high' | 'medium' | 'low';
  /** Why, in words, for the result page and the asset */
  evidence: string[];
}

const BMC_FAMILIES: Array<{ match: RegExp; family: string; vendor: string; type: AssetType }> = [
  { match: /dell/i, family: 'iDRAC', vendor: 'Dell', type: 'IDRAC' },
  { match: /hpe|hewlett|^hp\b/i, family: 'iLO', vendor: 'HPE', type: 'ILO' },
  { match: /lenovo/i, family: 'XCC', vendor: 'Lenovo', type: 'BMC' },
  { match: /supermicro/i, family: 'Supermicro BMC', vendor: 'Supermicro', type: 'BMC' },
  { match: /openbmc/i, family: 'OpenBMC', vendor: 'OpenBMC', type: 'OPENBMC' },
  { match: /cisco/i, family: 'CIMC', vendor: 'Cisco', type: 'BMC' },
  { match: /ami|megarac/i, family: 'AMI BMC', vendor: 'AMI', type: 'BMC' },
  { match: /giga|gigabyte/i, family: 'Gigabyte BMC', vendor: 'Giga Computing', type: 'BMC' },
  { match: /asrock/i, family: 'ASRockRack BMC', vendor: 'ASRockRack', type: 'BMC' },
  { match: /inspur/i, family: 'Inspur BMC', vendor: 'Inspur', type: 'BMC' },
  { match: /asus/i, family: 'ASUS BMC', vendor: 'ASUS', type: 'BMC' },
];

const PORT_NAMES: Record<number, string> = { 22: 'SSH', 53: 'DNS', 80: 'HTTP', 161: 'SNMP', 443: 'HTTPS', 623: 'IPMI', 3389: 'RDP', 5900: 'VNC', 5985: 'WinRM', 5986: 'WinRM (TLS)', 8443: 'HTTPS (8443)' };
export const serviceName = (port: number) => PORT_NAMES[port] ?? `port ${port}`;

/**
 * What a discovered address most likely is, with the evidence. A device is only called a BMC when a management
 * service identified itself (Redfish service root, or an RMCP ping); open ports 443 or 22 alone leave it unknown.
 */
export function classify(e: HostEvidence): Classification {
  const evidence: string[] = [];
  if (e.openPorts.length) evidence.push(`answers on ${e.openPorts.map(serviceName).join(', ')}`);
  if (e.hostname) evidence.push(`reverse DNS ${e.hostname}`);

  if (e.redfish) {
    const text = `${e.redfish.vendor ?? ''} ${e.redfish.model ?? ''}`;
    const hit = BMC_FAMILIES.find((f) => f.match.test(text));
    evidence.unshift(`Redfish service root identifies itself as ${[e.redfish.vendor, e.redfish.model].filter(Boolean).join(' ') || 'a Redfish BMC'}`);
    if (e.ipmi) evidence.push('RMCP ping answered on UDP 623');
    return {
      type: hit?.type ?? 'BMC',
      family: hit?.family ?? (e.redfish.vendor ? `${e.redfish.vendor} BMC` : 'Redfish BMC'),
      vendor: hit?.vendor ?? e.redfish.vendor ?? null,
      model: e.redfish.model ?? null,
      confidence: 'high',
      evidence,
    };
  }

  const name = e.hostname ?? '';
  const byName = /idrac/i.test(name) ? BMC_FAMILIES[0] : /\bilo\b|-ilo|ilo-/i.test(name) ? BMC_FAMILIES[1] : BMC_FAMILIES.find((f) => name && f.match.test(name));

  if (e.ipmi) {
    evidence.unshift('RMCP ping answered on UDP 623 (IPMI)');
    if (byName) evidence.push(`name says ${byName.family}`);
    return { type: byName?.type ?? 'BMC', family: byName?.family ?? 'IPMI BMC', vendor: byName?.vendor ?? null, model: null, confidence: 'medium', evidence };
  }

  if (byName && (byName.family === 'iDRAC' || byName.family === 'iLO')) {
    return { type: byName.type, family: byName.family, vendor: byName.vendor, model: null, confidence: 'medium', evidence: [`name says ${byName.family}`, ...evidence] };
  }
  if (/switch|^sw[-_0-9]|[-_]sw[-_0-9]|core-|tor-|leaf|spine/i.test(name)) {
    return { type: 'SWITCH', family: null, vendor: null, model: null, confidence: 'low', evidence: ['name looks like a switch', ...evidence] };
  }
  if (/router|^rtr|gw[-_0-9]|firewall|^fw[-_0-9]/i.test(name)) {
    return { type: 'UNKNOWN', family: 'router or firewall (by name)', vendor: null, model: null, confidence: 'low', evidence: ['name looks like a router or firewall', ...evidence] };
  }

  if (e.openPorts.includes(443) && e.openPorts.includes(5900)) {
    evidence.push('HTTPS and VNC without a Redfish service: possibly an older BMC web interface; add its login to find out');
  } else if (e.openPorts.length) {
    evidence.push('no management service identified itself; open ports alone do not say what this is');
  }
  return { type: 'UNKNOWN', family: null, vendor: null, model: null, confidence: 'low', evidence };
}
