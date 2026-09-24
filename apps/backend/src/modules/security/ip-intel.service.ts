import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import { promises as dns } from 'dns';
import type { IpIntel } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { isPrivateIp, normalizeIp } from '../../common/utils/ip.util';

const CACHE_DAYS = 7;

interface RdapEntity {
  roles?: string[];
  vcardArray?: [string, Array<[string, unknown, string, unknown]>];
  entities?: RdapEntity[];
}

interface RdapNetwork {
  name?: string;
  country?: string;
  handle?: string;
  startAddress?: string;
  endAddress?: string;
  cidr0_cidrs?: Array<{ v4prefix?: string; v6prefix?: string; length?: number }>;
  entities?: RdapEntity[];
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]).catch(() => null);
}

const vcard = (e: RdapEntity, key: string): string | undefined => {
  const f = e.vcardArray?.[1]?.find((x) => x[0] === key);
  return f && typeof f[3] === 'string' && f[3].trim() ? f[3].trim() : undefined;
};

/**
 * Organisation that holds the address block. Uses organisation entities (ARIN, RIPE), then the
 * registry description (APNIC puts the company there). Contacts that are individual people are
 * skipped on purpose: we want the network owner, not a person's name.
 */
function orgFromNetwork(net: RdapNetwork & { remarks?: Array<{ description?: string[] }> }): string | undefined {
  const flat: RdapEntity[] = [];
  const walk = (list: RdapEntity[]) => list.forEach((e) => { flat.push(e); walk(e.entities ?? []); });
  walk(net.entities ?? []);
  const orgs = flat.filter((e) => vcard(e, 'kind') === 'org' && !e.roles?.includes('abuse'));
  const registrantOrg = orgs.find((e) => e.roles?.includes('registrant')) ?? orgs[0];
  const fromEntity = registrantOrg && vcard(registrantOrg, 'fn');
  if (fromEntity) return fromEntity;
  const description = net.remarks?.flatMap((r) => r.description ?? []).find((d) => d.trim().length > 2);
  if (description) return description.trim();
  const registrant = flat.find((e) => e.roles?.includes('registrant') && vcard(e, 'kind') !== 'individual');
  return registrant ? vcard(registrant, 'fn') : undefined;
}

/** ARIN leaves the network's country empty; the owning organisation's postal address has it. */
function countryFromEntities(entities: RdapEntity[] = []): string | undefined {
  for (const e of entities) {
    if (vcard(e, 'kind') !== 'org') continue;
    const adr = e.vcardArray?.[1]?.find((x) => x[0] === 'adr');
    const params = adr?.[1] as { label?: string; cc?: string } | undefined;
    if (params?.cc) return params.cc;
    const lastLine = params?.label?.split('\n').map((s) => s.trim()).filter(Boolean).pop();
    if (lastLine && lastLine.length <= 40) return lastLine;
    const parts = adr?.[3];
    if (Array.isArray(parts) && typeof parts[6] === 'string' && parts[6].trim()) return parts[6].trim();
  }
  return undefined;
}

/**
 * "Where did this attack come from": owner network, organisation and country of an IP from the
 * public RDAP registries (APNIC, RIPE, ARIN, ...), plus reverse DNS. Results are cached.
 */
@Injectable()
export class IpIntelService {
  private readonly logger = new Logger(IpIntelService.name);
  private readonly enabled = process.env.SECURITY_IP_LOOKUP !== 'false';
  private readonly inflight = new Map<string, Promise<IpIntel | null>>();

  constructor(private readonly prisma: PrismaService) {}

  async get(ip: string): Promise<IpIntel | null> {
    const n = normalizeIp(ip);
    if (!n) return null;
    return this.prisma.ipIntel.findUnique({ where: { ip: n } });
  }

  async getMany(ips: string[]): Promise<Map<string, IpIntel>> {
    const rows = await this.prisma.ipIntel.findMany({ where: { ip: { in: ips } } });
    return new Map(rows.map((r) => [r.ip, r]));
  }

  /** Looks the IP up (or returns the cached answer). Never throws. */
  lookup(ip: string, force = false): Promise<IpIntel | null> {
    const n = normalizeIp(ip);
    if (!n) return Promise.resolve(null);
    const key = `${n}:${force}`;
    const running = this.inflight.get(key);
    if (running) return running;
    const p = this.doLookup(n, force).finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private async doLookup(ip: string, force: boolean): Promise<IpIntel | null> {
    const cached = await this.prisma.ipIntel.findUnique({ where: { ip } });
    const fresh = cached && Date.now() - cached.fetchedAt.getTime() < CACHE_DAYS * 86_400_000;
    if (cached && fresh && !force) return cached;

    const isPrivate = isPrivateIp(ip);
    const data: Omit<IpIntel, 'ip' | 'fetchedAt'> = {
      isPrivate,
      reverseDns: null,
      networkName: isPrivate ? 'Private network' : null,
      org: isPrivate ? 'Inside your own network (LAN, VPN or data center)' : null,
      country: null,
      cidr: null,
    };

    const ptr = await withTimeout(dns.reverse(ip), 3000);
    if (ptr && ptr.length) data.reverseDns = ptr[0];

    if (!isPrivate && this.enabled) {
      try {
        const res = await axios.get<RdapNetwork>(`https://rdap.org/ip/${encodeURIComponent(ip)}`, {
          timeout: 8000,
          maxRedirects: 5,
          headers: { Accept: 'application/rdap+json, application/json' },
        });
        const net = res.data;
        data.networkName = net.name ?? net.handle ?? null;
        data.country = net.country ?? countryFromEntities(net.entities) ?? null;
        data.org = orgFromNetwork(net) ?? null;
        const c = net.cidr0_cidrs?.[0];
        data.cidr = c ? `${c.v4prefix ?? c.v6prefix}/${c.length}` : net.startAddress && net.endAddress ? `${net.startAddress} - ${net.endAddress}` : null;
      } catch (err) {
        this.logger.debug(`RDAP lookup for ${ip} failed: ${err instanceof Error ? err.message : err}`);
        if (cached) return cached; // keep the older answer rather than blanking it
      }
    }

    return this.prisma.ipIntel.upsert({
      where: { ip },
      create: { ip, ...data },
      update: { ...data, fetchedAt: new Date() },
    });
  }
}
