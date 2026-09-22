'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';
import { toast } from 'sonner';

export type VMwarePowerAction = 'powerOn' | 'powerOff' | 'reset' | 'suspend';
export type VMwareHostPowerAction = 'powerOn' | 'powerOff' | 'reboot' | 'standby';
export type VMwarePowerState = 'poweredOn' | 'poweredOff' | 'suspended' | 'unknown';

export interface VMwareHost {
  id: string;
  name: string;
  ipAddress: string;
  version: string;
  build: string;
  status: 'connected' | 'disconnected' | 'notResponding' | 'unknown';
  powerState: 'poweredOn' | 'poweredOff' | 'unknown';
  cpuCores: number;
  cpuMhz: number;
  memoryGB: number;
  cpuUsageMhz?: number;
  memoryUsageGB?: number;
  vmCount: number;
  orgId: string;
  lastSyncedAt?: string;
}

export interface VMwareVM {
  id: string;
  name: string;
  hostId: string;
  hostName?: string;
  guestOs?: string;
  powerState: VMwarePowerState;
  cpuCount: number;
  memoryMB: number;
  diskGB: number;
  ipAddresses: string[];
  vmwareId: string;
  tools?: {
    status: string;
    version?: string;
  };
  cpuUsageMhz?: number;
  memoryUsageMB?: number;
  orgId: string;
  lastSyncedAt?: string;
}

export interface VMwareResourcePool {
  id: string;
  name: string;
  hostId: string;
  cpuLimitMhz?: number;
  cpuReservationMhz?: number;
  memoryLimitMB?: number;
  memoryReservationMB?: number;
  vmCount: number;
}

export function useVMwareHosts(orgId?: string) {
  return useQuery({
    queryKey: ['vmware', 'hosts', orgId],
    queryFn: () =>
      apiGet<VMwareHost[]>('/vmware/hosts', orgId ? { orgId } : {}),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useVMwareHost(id: string) {
  return useQuery({
    queryKey: ['vmware', 'host', id],
    queryFn: () => apiGet<VMwareHost>(`/vmware/hosts/${id}`),
    enabled: !!id,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useVMwareVMs(hostId?: string) {
  return useQuery({
    queryKey: ['vmware', 'vms', hostId],
    queryFn: () =>
      apiGet<{ items: VMwareVM[]; total: number }>(
        '/vmware/vms',
        hostId ? { hostId } : {},
      ),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useVMwareVM(id: string) {
  return useQuery({
    queryKey: ['vmware', 'vm', id],
    queryFn: () => apiGet<VMwareVM>(`/vmware/vms/${id}`),
    enabled: !!id,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useVMwarePowerAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: VMwarePowerAction }) =>
      apiPost<{ success: boolean; message: string }>(`/vmware/vms/${id}/power`, { action }),
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: ['vmware', 'vms'] });
      qc.invalidateQueries({ queryKey: ['vmware', 'vm', variables.id] });
      toast.success(`VM power action (${variables.action}) executed successfully`);
    },
    onError: (error: Error) => {
      toast.error(`Power action failed: ${error.message}`);
    },
  });
}

export function useVMwareHostPowerAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: VMwareHostPowerAction }) =>
      apiPost<{ success: boolean; message: string }>(`/vmware/hosts/${id}/power`, { action }),
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: ['vmware', 'hosts'] });
      qc.invalidateQueries({ queryKey: ['vmware', 'host', variables.id] });
      toast.success(`Host power action (${variables.action}) executed successfully`);
    },
    onError: (error: Error) => {
      toast.error(`Host power action failed: ${error.message}`);
    },
  });
}

export function useVMwareResourcePool(hostId: string) {
  return useQuery({
    queryKey: ['vmware', 'resource-pools', hostId],
    queryFn: () => apiGet<VMwareResourcePool[]>(`/vmware/hosts/${hostId}/resource-pools`),
    enabled: !!hostId,
    staleTime: 60_000,
  });
}

export function useSyncVMware() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiPost<{ success: boolean; message: string }>('/vmware/sync'),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['vmware', 'hosts'] });
      qc.invalidateQueries({ queryKey: ['vmware', 'vms'] });
      toast.success('VMware sync initiated');
    },
    onError: (error: Error) => {
      toast.error(`VMware sync failed: ${error.message}`);
    },
  });
}
