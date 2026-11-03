'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';

export interface DcAgent {
  id: string;
  name: string;
  location: string | null;
  allowedNetworks: string[];
  version: string | null;
  hostname: string | null;
  remoteIp: string | null;
  lastSeenAt: string | null;
  createdAt: string;
  online: boolean;
  connectedSince: string | null;
  assetCount: number;
}

export function useAgents() {
  return useQuery({
    queryKey: ['agents'],
    queryFn: () => apiGet<DcAgent[]>('/agents'),
    refetchInterval: 15_000,
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ['agents'] });
    qc.invalidateQueries({ queryKey: ['assets'] });
  };
}

export function useCreateAgent() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (dto: { name: string; location?: string }) => apiPost<DcAgent & { token: string }>('/agents', dto),
    onSuccess: invalidate,
  });
}

export function useUpdateAgent() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: ({ id, ...dto }: { id: string; name?: string; location?: string }) => apiPatch<DcAgent>(`/agents/${id}`, dto),
    onSuccess: invalidate,
  });
}

export function useRotateAgentToken() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => apiPost<{ id: string; token: string }>(`/agents/${id}/rotate-token`),
    onSuccess: invalidate,
  });
}

export function useDeleteAgent() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => apiDelete(`/agents/${id}`),
    onSuccess: invalidate,
  });
}

// ── Picking the agent for a BMC address ──────────────────────────────────────

const ipToInt = (ip: string) => ip.split('.').reduce((n, p) => n * 256 + Number(p), 0) >>> 0;
export const isIpv4 = (s: string) => /^(\d{1,3})(\.\d{1,3}){3}$/.test(s) && s.split('.').every((p) => Number(p) <= 255);

export function inCidr(ip: string, cidr: string): boolean {
  const [base, bitsRaw = '32'] = cidr.split('/');
  const bits = Number(bitsRaw);
  if (!isIpv4(ip) || !isIpv4(base) || !(bits >= 0 && bits <= 32)) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return ((ipToInt(ip) & mask) >>> 0) === ((ipToInt(base) & mask) >>> 0);
}

/** The agent whose allowed networks contain this address (most specific network wins). */
export function suggestAgent(agents: DcAgent[] | undefined, ip: string | undefined): DcAgent | undefined {
  if (!agents || !ip || !isIpv4(ip.trim())) return undefined;
  let best: { agent: DcAgent; bits: number } | undefined;
  for (const a of agents) {
    for (const n of a.allowedNetworks) {
      const bits = Number(n.split('/')[1] ?? 32);
      if (inCidr(ip.trim(), n) && (!best || bits > best.bits)) best = { agent: a, bits };
    }
  }
  return best?.agent;
}

/** RFC 1918 private address: needs a DC agent unless IronWatch runs inside that network. */
export function isPrivateIpv4(ip: string | undefined): boolean {
  if (!ip || !isIpv4(ip.trim())) return false;
  return ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'].some((c) => inCidr(ip.trim(), c));
}
