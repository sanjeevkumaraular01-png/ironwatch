'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiDelete, apiGet, apiPost } from '@/lib/api';

export type SecurityEventType =
  | 'LOGIN_FAILED'
  | 'LOGIN_LOCKED'
  | 'BRUTE_FORCE'
  | 'PASSWORD_SPRAY'
  | 'DISTRIBUTED_ATTACK'
  | 'API_SCAN'
  | 'BLOCKED_REQUEST'
  | 'BMC_LOGIN_FAILED'
  | 'BMC_LOGIN_SUCCESS'
  | 'BMC_BRUTE_FORCE'
  | 'BMC_SUSPICIOUS_LOGIN'
  | 'IP_BLOCKED'
  | 'IP_UNBLOCKED';

export type SecuritySource = 'IRONWATCH' | 'BMC';
export type Severity = 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';

export interface IpIntel {
  org: string | null;
  networkName: string | null;
  country: string | null;
  reverseDns: string | null;
  cidr: string | null;
}

export interface SecurityEvent {
  id: string;
  source: SecuritySource;
  type: SecurityEventType;
  severity: Severity;
  sourceIp: string | null;
  target: string | null;
  userAgent: string | null;
  message: string;
  occurredAt: string;
  asset: { id: string; hostname: string | null } | null;
}

export interface SourceRow {
  ip: string;
  attempts: number;
  lastSeen: string;
  types: { type: SecurityEventType; count: number }[];
  isPrivate: boolean;
  intel: IpIntel | null;
  blocked: { until: string | null; origin: string } | null;
}

export interface SecuritySummary {
  hours: number;
  totals: {
    attempts: number;
    failedLogins: number;
    bmcFailures: number;
    bmcLogins: number;
    incidents: number;
    uniqueSources: number;
    blockedIps: number;
  };
  topSources: SourceRow[];
  topTargets: { target: string; attempts: number }[];
  incidents: SecurityEvent[];
  timeline: { at: string; ironwatch: number; bmc: number }[];
}

export interface BlockedIp {
  id: string;
  ip: string;
  reason: string;
  origin: 'auto' | 'manual';
  expiresAt: string | null;
  hits: number;
  createdAt: string;
}

export interface IpDetail {
  ip: string;
  isPrivate: boolean;
  intel: (IpIntel & { fetchedAt: string }) | null;
  firstSeen: string | null;
  byType: { type: SecurityEventType; count: number }[];
  blocked: BlockedIp | null;
  events: SecurityEvent[];
}

export function useSecuritySummary(hours: number) {
  return useQuery({
    queryKey: ['security-summary', hours],
    queryFn: () => apiGet<SecuritySummary>('/security/summary', { hours }),
    refetchInterval: 30_000,
  });
}

export function useSecurityEvents(filters: { source?: SecuritySource; ip?: string; page?: number; limit?: number }) {
  return useQuery({
    queryKey: ['security-events', filters],
    queryFn: () =>
      apiGet<{ items: SecurityEvent[]; total: number; totalPages: number }>('/security/events', {
        limit: 50,
        ...filters,
      }),
    refetchInterval: 30_000,
  });
}

export function useIpDetail(ip: string | null, refresh = false) {
  return useQuery({
    queryKey: ['security-ip', ip, refresh],
    queryFn: () => apiGet<IpDetail>(`/security/ip/${ip}`, refresh ? { refresh: true } : undefined),
    enabled: !!ip,
  });
}

export function useBlockedIps() {
  return useQuery({
    queryKey: ['security-blocked'],
    queryFn: () => apiGet<BlockedIp[]>('/security/blocked'),
    refetchInterval: 30_000,
  });
}

function useRefreshSecurity() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ['security-summary'] });
    qc.invalidateQueries({ queryKey: ['security-events'] });
    qc.invalidateQueries({ queryKey: ['security-blocked'] });
    qc.invalidateQueries({ queryKey: ['security-ip'] });
  };
}

export function useBlockIp() {
  const refresh = useRefreshSecurity();
  return useMutation({
    mutationFn: (body: { ip: string; reason: string; minutes?: number }) => apiPost<BlockedIp>('/security/blocked', body),
    onSuccess: refresh,
  });
}

export function useUnblockIp() {
  const refresh = useRefreshSecurity();
  return useMutation({
    mutationFn: (ip: string) => apiDelete(`/security/blocked/${ip}`),
    onSuccess: refresh,
  });
}

export interface TrustedIp {
  id: string;
  cidr: string;
  note: string | null;
  createdAt: string;
}

export function useTrustedIps() {
  return useQuery({ queryKey: ['security-trusted'], queryFn: () => apiGet<TrustedIp[]>('/security/trusted') });
}

export function useMyIp() {
  return useQuery({ queryKey: ['security-my-ip'], queryFn: () => apiGet<{ ip: string | null; trusted: boolean }>('/security/my-ip') });
}

export function useTrustIp() {
  const qc = useQueryClient();
  const refresh = useRefreshSecurity();
  return useMutation({
    mutationFn: (body: { cidr: string; note?: string }) => apiPost<TrustedIp>('/security/trusted', body),
    onSuccess: () => {
      refresh();
      qc.invalidateQueries({ queryKey: ['security-trusted'] });
      qc.invalidateQueries({ queryKey: ['security-my-ip'] });
    },
  });
}

export function useUntrustIp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete(`/security/trusted/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['security-trusted'] });
      qc.invalidateQueries({ queryKey: ['security-my-ip'] });
    },
  });
}
