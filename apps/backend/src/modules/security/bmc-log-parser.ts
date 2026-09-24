import { extractIpv4 } from '../../common/utils/ip.util';

/** One entry from a Redfish LogService (iDRAC Lifecycle log, iLO event log, OpenBMC event log, ...). */
export interface RedfishLogEntry {
  Id?: string;
  Message?: string;
  MessageId?: string;
  Created?: string;
  Severity?: string;
  '@odata.id'?: string;
}

export interface BmcLoginEvent {
  kind: 'failed' | 'success';
  ip: string;
  user?: string;
  via?: string;
  message: string;
  at: Date;
}

// Dell iDRAC: USR0031 "Unable to log in for root from 1.2.3.4 using GUI."
//             USR0034 "Login attempt alert for root from 1.2.3.4 using SSH, IP will be blocked ..."
//             USR0030 "Successfully logged in using root, from 1.2.3.4 and GUI."
// HPE iLO:    "Browser login failure from: 1.2.3.4" / "Failed login for user root from IP 1.2.3.4"
//             "Browser login: root - 1.2.3.4(host)"
// Supermicro / OpenBMC / others: "... login failed ...", "authentication failure ... rhost=1.2.3.4"
const FAILED_RE =
  /(unable to log ?in|log ?in fail|failed log ?in|login attempt alert|authentication fail|invalid (user|password|credential)|bad password|incorrect password|access denied)/i;
const SUCCESS_RE = /(successfully logged in|login success|logged in (as|using|from)|browser login:|session (opened|created) for)/i;
const FAILED_IDS = /^(USR0031|USR0034|USR8505|IAUTH|SEC0)/i;
const SUCCESS_IDS = /^(USR0030|USR0032)/i;

function userFrom(msg: string): string | undefined {
  const m =
    /\bfor (?:user )?['"]?([\w.@-]+)['"]? from\b/i.exec(msg) ??
    /\busing ([\w.@-]+), from\b/i.exec(msg) ??
    /\buser[= ]['"]?([\w.@-]+)/i.exec(msg) ??
    /browser login:\s*([\w.@-]+)/i.exec(msg);
  return m?.[1];
}

function viaFrom(msg: string): string | undefined {
  const m = /\b(?:using|and|via)\s+(GUI|SSH|Telnet|IPMI|Redfish|WSMan|RACADM|Web|HTTPS?|serial)\b/i.exec(msg);
  if (m) return m[1].toUpperCase();
  if (/browser/i.test(msg)) return 'WEB';
  return undefined;
}

/** Turns a BMC log entry into a login event with the remote IP, or null when it is not a login. */
export function parseBmcLogEntry(entry: RedfishLogEntry): BmcLoginEvent | null {
  const msg = (entry.Message ?? '').trim();
  if (!msg) return null;
  const id = entry.MessageId?.split('.').pop() ?? '';

  let kind: BmcLoginEvent['kind'] | null = null;
  if (FAILED_IDS.test(id) || FAILED_RE.test(msg)) kind = 'failed';
  else if (SUCCESS_IDS.test(id) || SUCCESS_RE.test(msg)) kind = 'success';
  if (!kind) return null;

  const ip = extractIpv4(msg);
  if (!ip) return null; // without a source address there is nothing to trace

  const created = entry.Created ? new Date(entry.Created) : new Date();
  return {
    kind,
    ip,
    user: userFrom(msg),
    via: viaFrom(msg),
    message: msg,
    at: Number.isNaN(created.getTime()) ? new Date() : created,
  };
}
