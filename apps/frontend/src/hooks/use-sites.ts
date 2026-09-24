'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost, apiPatch, apiDelete } from '@/lib/api';

export interface Site {
  id: string;
  name: string;
  code: string;
  city?: string | null;
  region?: string | null;
  address?: string | null;
  managementSubnets: string[];
  gatewayTunnelIp?: string | null;
  notes?: string | null;
  createdAt: string;
  assetCounts: { total: number; online: number; offline: number; degraded: number; other: number };
  openAlerts: number;
  /** Every server at the site is offline: usually the VPN link to that site */
  linkSuspect: boolean;
  lastSeenAt: string | null;
}

export interface SiteInput {
  name: string;
  code: string;
  city?: string;
  region?: string;
  address?: string;
  managementSubnets?: string[];
  gatewayTunnelIp?: string;
  notes?: string;
}

export interface SiteSaveResult extends Site {
  warnings: string[];
  adoptedAssets: number;
}

export function useSites() {
  return useQuery({
    queryKey: ['sites'],
    queryFn: () => apiGet<{ items: Site[]; unassigned: number }>('/sites'),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

/** Which site a BMC/host IP belongs to, by the sites' management subnets. */
export function useSiteMatch(ip: string | undefined) {
  const valid = !!ip && /^\d{1,3}(\.\d{1,3}){3}$/.test(ip.trim());
  return useQuery({
    queryKey: ['site-match', ip],
    queryFn: () => apiGet<{ site: { id: string; name: string; code: string } | null }>('/sites/match', { ip: ip!.trim() }),
    enabled: valid,
    staleTime: 60_000,
  });
}

function useInvalidateSites() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ['sites'] });
    qc.invalidateQueries({ queryKey: ['assets'] });
    qc.invalidateQueries({ queryKey: ['site-match'] });
  };
}

export function useCreateSite() {
  const invalidate = useInvalidateSites();
  return useMutation({
    mutationFn: (data: SiteInput) => apiPost<SiteSaveResult>('/sites', data),
    onSuccess: invalidate,
  });
}

export function useUpdateSite() {
  const invalidate = useInvalidateSites();
  return useMutation({
    mutationFn: ({ id, ...data }: Partial<SiteInput> & { id: string }) => apiPatch<SiteSaveResult>(`/sites/${id}`, data),
    onSuccess: invalidate,
  });
}

export function useDeleteSite() {
  const invalidate = useInvalidateSites();
  return useMutation({
    mutationFn: (id: string) => apiDelete(`/sites/${id}`),
    onSuccess: invalidate,
  });
}
