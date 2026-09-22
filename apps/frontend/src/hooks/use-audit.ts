'use client';

import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';

export interface AuditLog {
  id: string;
  orgId: string;
  userId?: string;
  userEmail?: string;
  action: string;
  resource: string;
  resourceId?: string;
  resourceName?: string;
  ipAddress?: string;
  userAgent?: string;
  status: 'SUCCESS' | 'FAILURE';
  details?: Record<string, unknown>;
  errorMessage?: string;
  createdAt: string;
}

export interface AuditLogFilters {
  orgId?: string;
  userId?: string;
  action?: string;
  resource?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export function useAuditLogs(params: AuditLogFilters = {}) {
  return useQuery({
    queryKey: ['audit', 'logs', params],
    queryFn: () =>
      apiGet<{ items: AuditLog[]; total: number; page: number; totalPages: number }>(
        '/audit',
        params as Record<string, unknown>,
      ),
    staleTime: 30_000,
  });
}

export function useResourceAudit(resource: string, resourceId: string) {
  return useQuery({
    queryKey: ['audit', 'resource', resource, resourceId],
    queryFn: () =>
      apiGet<{ items: AuditLog[]; total: number }>('/audit', { resource, resourceId }),
    enabled: !!resource && !!resourceId,
    staleTime: 30_000,
  });
}
