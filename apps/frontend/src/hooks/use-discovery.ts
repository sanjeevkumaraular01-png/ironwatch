'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';
import { toast } from 'sonner';

export type DiscoveryJobStatus = 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
export type DiscoveryProtocol = 'ICMP' | 'SNMP' | 'SSH' | 'IPMI' | 'REDFISH' | 'WMI';

export interface DiscoveryJob {
  id: string;
  name: string;
  status: DiscoveryJobStatus;
  subnet: string;
  protocols: DiscoveryProtocol[];
  totalHosts: number;
  scannedHosts: number;
  discoveredAssets: number;
  startedAt?: string;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;
  orgId: string;
  createdBy: string;
  errorMessage?: string;
}

export interface DiscoveryJobResult {
  id: string;
  jobId: string;
  ipAddress: string;
  hostname?: string;
  status: 'DISCOVERED' | 'ALREADY_EXISTS' | 'FAILED';
  assetId?: string;
  protocols: DiscoveryProtocol[];
  responseTime?: number;
  error?: string;
  discoveredAt: string;
}

export interface DiscoveryJobFilters {
  status?: DiscoveryJobStatus;
  page?: number;
  limit?: number;
}

export interface DiscoveryResultFilters {
  status?: 'DISCOVERED' | 'ALREADY_EXISTS' | 'FAILED';
  page?: number;
  limit?: number;
}

export interface CreateDiscoveryJobDto {
  name: string;
  subnet: string;
  protocols?: DiscoveryProtocol[];
  credentials?: {
    sshUsername?: string;
    sshPassword?: string;
    ipmiUsername?: string;
    ipmiPassword?: string;
    snmpCommunity?: string;
    redfishUsername?: string;
    redfishPassword?: string;
  };
}

export function useDiscoveryJobs(params: DiscoveryJobFilters = {}) {
  return useQuery({
    queryKey: ['discovery', 'jobs', params],
    queryFn: () =>
      apiGet<{ items: DiscoveryJob[]; total: number; page: number; totalPages: number }>(
        '/discovery/jobs',
        params as Record<string, unknown>,
      ),
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

export function useDiscoveryJob(id: string) {
  return useQuery({
    queryKey: ['discovery', 'job', id],
    queryFn: () => apiGet<DiscoveryJob>(`/discovery/jobs/${id}`),
    enabled: !!id,
    staleTime: 10_000,
    refetchInterval: (query) => {
      const data = query.state.data as DiscoveryJob | undefined;
      if (data?.status === 'RUNNING' || data?.status === 'PENDING') return 5_000;
      return false;
    },
  });
}

export function useDiscoveryJobResults(jobId: string, params: DiscoveryResultFilters = {}) {
  return useQuery({
    queryKey: ['discovery', 'job', jobId, 'results', params],
    queryFn: () =>
      apiGet<{ items: DiscoveryJobResult[]; total: number; page: number; totalPages: number }>(
        `/discovery/jobs/${jobId}/results`,
        params as Record<string, unknown>,
      ),
    enabled: !!jobId,
    staleTime: 15_000,
  });
}

export function useCreateDiscoveryJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateDiscoveryJobDto) => apiPost<DiscoveryJob>('/discovery/jobs', data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['discovery', 'jobs'] });
      toast.success('Discovery job created successfully');
    },
    onError: (error: Error) => {
      toast.error(`Failed to create discovery job: ${error.message}`);
    },
  });
}

export function useCancelDiscoveryJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiPost<DiscoveryJob>(`/discovery/jobs/${id}/cancel`),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: ['discovery', 'jobs'] });
      qc.invalidateQueries({ queryKey: ['discovery', 'job', id] });
      toast.success('Discovery job cancelled');
    },
    onError: (error: Error) => {
      toast.error(`Failed to cancel discovery job: ${error.message}`);
    },
  });
}

export function useRetryDiscoveryJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiPost<DiscoveryJob>(`/discovery/jobs/${id}/retry`),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: ['discovery', 'jobs'] });
      qc.invalidateQueries({ queryKey: ['discovery', 'job', id] });
      toast.success('Discovery job retried');
    },
    onError: (error: Error) => {
      toast.error(`Failed to retry discovery job: ${error.message}`);
    },
  });
}
