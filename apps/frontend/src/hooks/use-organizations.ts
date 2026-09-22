'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost, apiPatch, apiDelete } from '@/lib/api';
import { toast } from 'sonner';

export interface Organization {
  id: string;
  name: string;
  slug: string;
  description?: string;
  logoUrl?: string;
  plan: 'FREE' | 'STARTER' | 'PROFESSIONAL' | 'ENTERPRISE';
  isActive: boolean;
  memberCount: number;
  assetCount: number;
  createdAt: string;
  updatedAt: string;
  settings?: {
    maxAssets?: number;
    maxUsers?: number;
    features?: string[];
  };
}

export interface CreateOrganizationDto {
  name: string;
  slug?: string;
  description?: string;
}

export interface UpdateOrganizationDto {
  name?: string;
  description?: string;
  logoUrl?: string;
  settings?: Organization['settings'];
}

export function useOrganizations() {
  return useQuery({
    queryKey: ['organizations'],
    queryFn: () => apiGet<{ items: Organization[]; total: number }>('/organizations'),
    staleTime: 30_000,
  });
}

export function useOrganization(id: string) {
  return useQuery({
    queryKey: ['organization', id],
    queryFn: () => apiGet<Organization>(`/organizations/${id}`),
    enabled: !!id,
    staleTime: 30_000,
  });
}

export function useCreateOrganization() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateOrganizationDto) => apiPost<Organization>('/organizations', data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['organizations'] });
      toast.success('Organization created successfully');
    },
    onError: (error: Error) => {
      toast.error(`Failed to create organization: ${error.message}`);
    },
  });
}

export function useUpdateOrganization() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateOrganizationDto }) =>
      apiPatch<Organization>(`/organizations/${id}`, data),
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: ['organizations'] });
      qc.invalidateQueries({ queryKey: ['organization', variables.id] });
      toast.success('Organization updated successfully');
    },
    onError: (error: Error) => {
      toast.error(`Failed to update organization: ${error.message}`);
    },
  });
}

export function useDeleteOrganization() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete<void>(`/organizations/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['organizations'] });
      toast.success('Organization deleted successfully');
    },
    onError: (error: Error) => {
      toast.error(`Failed to delete organization: ${error.message}`);
    },
  });
}
