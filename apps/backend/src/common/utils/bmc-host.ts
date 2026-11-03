import { isIP } from 'net';
import { isPrivateAddress } from './network-policy';

type Addressed = { hostname?: string | null; ipAddress?: string | null; ipmiAddress?: string | null };

/**
 * A device named by its IP ("10.12.14.153") is reached at that IP: a private address names the BMC,
 * a public one the host. Returns the fields with that address filled in when neither was given.
 */
export function impliedAddresses<T extends Addressed>(a: T): T {
  const name = a.hostname?.trim();
  if (!name || !isIP(name) || a.ipmiAddress?.trim() || a.ipAddress?.trim()) return a;
  return isPrivateAddress(name) ? { ...a, ipmiAddress: name } : { ...a, ipAddress: name };
}

/** The address IronWatch talks to: the BMC, else the host IP, else the name when it is an IP. Stray spaces in saved addresses are tolerated. */
export function bmcHostOf(a: Addressed): string | undefined {
  const x = impliedAddresses(a);
  return x.ipmiAddress?.trim() || x.ipAddress?.trim() || undefined;
}
