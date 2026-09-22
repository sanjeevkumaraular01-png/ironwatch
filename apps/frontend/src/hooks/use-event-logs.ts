'use client';

import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';

export type EventSeverity = 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';
export type EventSource = 'IPMI' | 'REDFISH' | 'SNMP' | 'SYSTEM' | 'USER' | 'AGENT';

export interface EventLog {
  id: string;
  assetId?: string;
  assetHostname?: string;
  severity: EventSeverity;
  source: EventSource;
  category?: string;
  message: string;
  details?: Record<string, unknown>;
  rawData?: string;
  orgId: string;
  createdAt: string;
}

export interface EventLogStats {
  total: number;
  bySeverity: Record<EventSeverity, number>;
  bySource: Record<EventSource, number>;
  last24hCount: number;
  last1hCount: number;
}

export interface EventLogFilters {
  assetId?: string;
  severity?: EventSeverity;
  source?: EventSource;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export function useEventLogs(assetId?: string, params: Omit<EventLogFilters, 'assetId'> = {}) {
  const queryParams: EventLogFilters = {
    ...(assetId && { assetId }),
    ...params,
  };
  return useQuery({
    queryKey: ['event-logs', queryParams],
    queryFn: () =>
      apiGet<{ items: EventLog[]; total: number; page: number; totalPages: number }>(
        '/event-logs',
        queryParams as Record<string, unknown>,
      ),
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

export function useAssetEvents(assetId: string, params: Omit<EventLogFilters, 'assetId'> = {}) {
  return useQuery({
    queryKey: ['event-logs', 'asset', assetId, params],
    queryFn: () =>
      apiGet<{ items: EventLog[]; total: number; page: number; totalPages: number }>(
        '/event-logs',
        { assetId, ...(params as Record<string, unknown>) },
      ),
    enabled: !!assetId,
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

export function useEventLogStats() {
  return useQuery({
    queryKey: ['event-logs', 'stats'],
    queryFn: () => apiGet<EventLogStats>('/event-logs/stats'),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}
