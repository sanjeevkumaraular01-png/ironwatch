import { Logger } from '@nestjs/common';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import * as dns from 'dns/promises';
import * as https from 'https';
import axios from 'axios';
import { PrismaService } from '../../prisma/prisma.service';
import { ping, probePort, rmcpPing } from '../../common/utils/network.util';
import { DiscoveryService } from './discovery.service';
import { AgentTunnelService } from '../agents/agent-tunnel.service';
import { classify } from './classify';

interface ScanJobData {
  jobId: string;
  orgId: string;
  cidrRange: string;
  protocols: string[];
  timeout?: number;
  ports?: number[];
  /** Scan through this DC agent (private networks): TCP checks on the agent's allowed ports, IPMI through its UDP relay; no ping / DNS */
  agentId?: string;
}

/** Through a DC agent: the ports worth asking about, limited to what the agent's ALLOW_PORTS permit */
const AGENT_PORTS = [443, 22, 80, 5900];

const MAX_HOSTS = 4096;
const CONCURRENCY = 32;
const PROTOCOL_PORTS: Record<string, number> = { SSH: 22, HTTP: 80, HTTPS: 443, REDFISH: 443, IPMI: 623 };

function expandCidr(cidr: string): string[] {
  const [ip, prefixStr] = cidr.split('/');
  const prefix = Number(prefixStr ?? 32);
  const octets = ip.split('.').map(Number);
  if (octets.length !== 4 || octets.some((o) => isNaN(o) || o < 0 || o > 255) || prefix < 0 || prefix > 32) {
    throw new Error(`Invalid CIDR: ${cidr}`);
  }
  const base = ((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0;
  const size = 2 ** (32 - prefix);
  const network = prefix === 0 ? 0 : (base & (~0 << (32 - prefix))) >>> 0;
  const start = size > 2 ? network + 1 : network;
  const end = size > 2 ? network + size - 2 : network + size - 1;
  const hosts: string[] = [];
  for (let n = start; n <= end && hosts.length < MAX_HOSTS; n++) {
    hosts.push([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'));
  }
  return hosts;
}

async function probeRedfish(ip: string, timeoutMs: number, httpsAgent?: https.Agent): Promise<{ vendor?: string; model?: string } | null> {
  try {
    const res = await axios.get(`https://${ip}/redfish/v1`, {
      timeout: timeoutMs,
      httpsAgent: httpsAgent ?? new https.Agent({ rejectUnauthorized: false }),
      proxy: false,
      validateStatus: () => true,
    });
    if (res.status >= 200 && res.status < 300 && res.data && typeof res.data === 'object' && 'RedfishVersion' in res.data) {
      const d = res.data as { Vendor?: string; Product?: string; Oem?: Record<string, unknown> };
      const vendor = d.Vendor ?? (d.Oem ? Object.keys(d.Oem)[0] : undefined);
      return { vendor, model: d.Product };
    }
  } catch {
    // not a Redfish endpoint
  }
  return null;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return results;
}

@Processor('discovery')
export class DiscoveryProcessor extends WorkerHost {
  private readonly logger = new Logger(DiscoveryProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly discoveryService: DiscoveryService,
    private readonly tunnel: AgentTunnelService,
  ) {
    super();
  }

  async process(job: Job<ScanJobData>) {
    if (job.name !== 'scan') throw new Error(`Unknown discovery job "${job.name}"`);
    return this.scan(job);
  }

  async scan(job: Job<ScanJobData>) {
    const { jobId, cidrRange, protocols = [], timeout = 2000 } = job.data;
    const upperProtocols = protocols.map((p) => String(p).toUpperCase());
    const useIcmp = upperProtocols.includes('ICMP') || upperProtocols.length === 0;
    const ports = Array.from(
      new Set([...(job.data.ports ?? []), ...upperProtocols.map((p) => PROTOCOL_PORTS[p]).filter(Boolean)]),
    );

    this.logger.log(`Scan ${jobId}: ${cidrRange} protocols=${upperProtocols.join(',')} ports=${ports.join(',')}`);

    let hosts: string[];
    try {
      hosts = expandCidr(cidrRange);
    } catch (err) {
      await this.discoveryService.markJobFailed(jobId, err instanceof Error ? err.message : String(err));
      return;
    }

    let discovered = 0;
    let skipped = 0;
    let failed = 0;
    let scanned = 0;
    const useIpmi = upperProtocols.includes('IPMI');
    const total = hosts.length;

    await this.prisma.discoveryJob.update({
      where: { id: jobId },
      data: { totalHosts: total, options: { timeout, ports: job.data.ports ?? [], progress: 0, ...(job.data.agentId && { agentId: job.data.agentId }) } },
    });

    const reportProgress = async (force = false) => {
      if (!force) scanned++;
      if (!force && scanned % 16 !== 0) return;
      const progress = Math.min(100, Math.round((scanned / Math.max(1, total)) * 100));
      await this.prisma.discoveryJob
        .update({ where: { id: jobId }, data: { discoveredHosts: discovered, options: { timeout, ports: job.data.ports ?? [], progress, ...(job.data.agentId && { agentId: job.data.agentId }) } } })
        .catch(() => undefined);
    };

    const agentId = job.data.agentId;
    if (agentId && !this.tunnel.isOnline(agentId)) {
      await this.discoveryService.markJobFailed(jobId, 'The DC agent for this scan is offline. Start it in that data center and run the scan again.');
      return;
    }
    const viaAgent = agentId ? this.tunnel.httpsAgentFor(agentId) : undefined;

    try {
      await mapLimit(hosts, agentId ? 16 : CONCURRENCY, async (ip) => {
        try {
          if (agentId) {
            // Private network through the DC agent: what answers on the ports the agent may open, an RMCP ping
            // through its UDP relay (agent 1.2+, 623 in ALLOW_PORTS), and is 443 a Redfish service?
            const t = Math.min(timeout, 2500);
            const allowed = this.tunnel.agentPorts(agentId);
            const tcpPorts = AGENT_PORTS.filter((p) => !allowed.length || allowed.includes(p));
            const open = await Promise.all(tcpPorts.map((p) => this.tunnel.probe(agentId, ip, p, t)));
            const openPorts = tcpPorts.filter((_, i) => open[i]);
            let ipmi = false;
            if (useIpmi && (!allowed.length || allowed.includes(623))) {
              try {
                const relay = await this.tunnel.openUdpRelay(agentId, ip, 623);
                try {
                  ipmi = await rmcpPing('127.0.0.1', t, relay.port);
                } finally {
                  relay.close();
                }
              } catch {
                // an agent before 1.2 has no UDP relay
              }
            }
            if (!openPorts.length && !ipmi) {
              skipped++;
              await reportProgress();
              return;
            }
            const redfish = openPorts.includes(443) ? await probeRedfish(ip, Math.max(t, 6000), viaAgent) : null;
            const c = classify({ redfish, ipmi, openPorts });
            await this.prisma.discoveryResult.create({
              data: {
                jobId,
                ipAddress: ip,
                isOnline: true,
                detectedType: c.type,
                vendor: c.vendor ?? undefined,
                model: c.model ?? undefined,
                openPorts: ipmi ? [...openPorts, 623] : openPorts,
                protocols: { redfish: !!redfish, ipmi, https: openPorts.includes(443), ssh: openPorts.includes(22), http: openPorts.includes(80), vnc: openPorts.includes(5900) },
                rawData: { via: 'dc-agent', agentId, family: c.family, confidence: c.confidence, evidence: c.evidence, ...(redfish && { redfish }) },
                processedAt: new Date(),
              },
            });
            discovered++;
            await reportProgress();
            return;
          }
          const [rtt, ipmi] = await Promise.all([
            useIcmp ? ping(ip, timeout) : Promise.resolve(null),
            useIpmi ? rmcpPing(ip, timeout) : Promise.resolve(false),
          ]);
          const portResults = await Promise.all(ports.map((p) => probePort(ip, p, timeout)));
          const openPorts = ports.filter((_, i) => portResults[i]);
          const isOnline = rtt !== null || ipmi || openPorts.length > 0;

          if (!isOnline) {
            skipped++;
            await reportProgress();
            return;
          }

          const redfish = openPorts.includes(443) ? await probeRedfish(ip, timeout) : null;
          const hostname = await dns.reverse(ip).then((n) => n[0]).catch(() => undefined);

          const c = classify({ redfish, ipmi, openPorts, hostname });

          const protocolMap: Record<string, boolean> = { icmp: rtt !== null };
          for (const p of upperProtocols) {
            const port = PROTOCOL_PORTS[p];
            if (port) protocolMap[p.toLowerCase()] = openPorts.includes(port);
          }
          if (ipmi) protocolMap.ipmi = true;
          if (redfish) protocolMap.redfish = true;

          await this.prisma.discoveryResult.create({
            data: {
              jobId,
              ipAddress: ip,
              hostname,
              isOnline: true,
              responseTimeMs: rtt ?? undefined,
              detectedType: c.type,
              vendor: c.vendor ?? undefined,
              model: c.model ?? undefined,
              openPorts,
              protocols: protocolMap,
              rawData: { family: c.family, confidence: c.confidence, evidence: c.evidence, ...(redfish && { redfish }) },
              processedAt: new Date(),
            },
          });
          discovered++;
          await reportProgress();
        } catch (err) {
          failed++;
          await reportProgress();
          this.logger.warn(`Scan ${jobId}: ${ip} failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      });

      await reportProgress(true);
      await this.discoveryService.markJobComplete(jobId, { discovered, failed, skipped });
      this.logger.log(`Scan ${jobId} complete: ${discovered} online, ${skipped} offline, ${failed} errors`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Scan ${jobId} failed: ${msg}`);
      await this.discoveryService.markJobFailed(jobId, msg);
    }
  }
}
