'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost, api } from '@/lib/api';
import { toast } from 'sonner';

export type FirmwareUpdateStatus =
  | 'PENDING'
  | 'DOWNLOADING'
  | 'VERIFYING'
  | 'APPLYING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export interface FirmwareUpdate {
  id: string;
  assetId: string;
  assetHostname?: string;
  component: string;
  currentVersion: string;
  targetVersion: string;
  status: FirmwareUpdateStatus;
  progress?: number;
  fileName: string;
  fileSize: number;
  checksum?: string;
  startedAt?: string;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;
  orgId: string;
  errorMessage?: string;
}

export interface FirmwareHistoryEntry {
  id: string;
  component: string;
  version: string;
  previousVersion?: string;
  installedAt: string;
  status: 'SUCCESS' | 'FAILED' | 'ROLLED_BACK';
  installedBy?: string;
}

export interface VirtualMediaItem {
  id: string;
  name: string;
  type: 'ISO' | 'IMG' | 'BIN' | 'OTHER';
  size: number;
  checksum?: string;
  uploadedAt: string;
  orgId: string;
}

export interface FirmwareFilters {
  assetId?: string;
  status?: FirmwareUpdateStatus;
  component?: string;
  page?: number;
  limit?: number;
}

export function useFirmwareUpdates(params: FirmwareFilters = {}) {
  return useQuery({
    queryKey: ['firmware', 'updates', params],
    queryFn: () =>
      apiGet<{ items: FirmwareUpdate[]; total: number; page: number; totalPages: number }>(
        '/firmware',
        params as Record<string, unknown>,
      ),
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

export function useFirmwareUpdate(id: string) {
  return useQuery({
    queryKey: ['firmware', 'update', id],
    queryFn: () => apiGet<FirmwareUpdate>(`/firmware/${id}`),
    enabled: !!id,
    staleTime: 10_000,
    refetchInterval: (query) => {
      const data = query.state.data as FirmwareUpdate | undefined;
      if (
        data?.status === 'PENDING' ||
        data?.status === 'DOWNLOADING' ||
        data?.status === 'VERIFYING' ||
        data?.status === 'APPLYING'
      ) {
        return 5_000;
      }
      return false;
    },
  });
}

export function useAssetFirmwareHistory(assetId: string) {
  return useQuery({
    queryKey: ['firmware', 'history', assetId],
    queryFn: () => apiGet<FirmwareHistoryEntry[]>(`/firmware/assets/${assetId}/history`),
    enabled: !!assetId,
    staleTime: 60_000,
  });
}

export function useUploadFirmware() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (formData: FormData) => {
      const res = await api.post<FirmwareUpdate>('/firmware/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      return res.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['firmware', 'updates'] });
      qc.invalidateQueries({ queryKey: ['firmware', 'library'] });
      toast.success('Firmware uploaded successfully');
    },
    onError: (error: Error) => {
      toast.error(`Failed to upload firmware: ${error.message}`);
    },
  });
}

export function useStartFirmwareUpdate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiPost<FirmwareUpdate>(`/firmware/${id}/start`),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: ['firmware', 'updates'] });
      qc.invalidateQueries({ queryKey: ['firmware', 'update', id] });
      toast.success('Firmware update started');
    },
    onError: (error: Error) => {
      toast.error(`Failed to start firmware update: ${error.message}`);
    },
  });
}

export function useCancelFirmwareUpdate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiPost<FirmwareUpdate>(`/firmware/${id}/cancel`),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: ['firmware', 'updates'] });
      qc.invalidateQueries({ queryKey: ['firmware', 'update', id] });
      toast.success('Firmware update cancelled');
    },
    onError: (error: Error) => {
      toast.error(`Failed to cancel firmware update: ${error.message}`);
    },
  });
}

export function useFirmwareLibrary() {
  return useQuery({
    queryKey: ['firmware', 'library'],
    queryFn: () => apiGet<VirtualMediaItem[]>('/virtual-media/library'),
    staleTime: 60_000,
  });
}
