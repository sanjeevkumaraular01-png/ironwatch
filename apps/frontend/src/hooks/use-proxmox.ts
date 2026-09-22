'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';
import { toast } from 'sonner';

export type ProxmoxPowerAction = 'start' | 'stop' | 'reset' | 'shutdown';
export type ProxmoxVMStatus = 'running' | 'stopped' | 'paused' | 'unknown';
export type ProxmoxNodeStatus = 'online' | 'offline' | 'unknown';

export interface ProxmoxCluster {
  id: string;
  name: string;
  host: string;
  port: number;
  status: 'connected' | 'disconnected' | 'error';
  nodeCount: number;
  vmCount: number;
  version?: string;
  orgId: string;
  lastSyncedAt?: string;
}

export interface ProxmoxNode {
  id: string;
  name: string;
  clusterId: string;
  clusterName?: string;
  status: ProxmoxNodeStatus;
  ipAddress?: string;
  cpuCores: number;
  cpuUsagePercent?: number;
  memoryGB: number;
  memoryUsageGB?: number;
  diskGB: number;
  diskUsageGB?: number;
  vmCount: number;
  uptimeSeconds?: number;
  orgId: string;
}

export interface ProxmoxVM {
  id: string;
  vmId: number;
  name: string;
  nodeId: string;
  nodeName?: string;
  clusterId: string;
  type: 'qemu' | 'lxc';
  status: ProxmoxVMStatus;
  cpuCount: number;
  cpuUsagePercent?: number;
  memoryMB: number;
  memoryUsageMB?: number;
  diskGB: number;
  ipAddresses?: string[];
  osType?: string;
  orgId: string;
  lastSyncedAt?: string;
}

export interface ProxmoxNodeStats {
  nodeId: string;
  timestamp: string;
  cpuUsagePercent: number;
  memoryUsageGB: number;
  memoryTotalGB: number;
  diskUsageGB: number;
  diskTotalGB: number;
  networkInMbps?: number;
  networkOutMbps?: number;
  loadAverage?: [number, number, number];
}

export function useProxmoxClusters() {
  return useQuery({
    queryKey: ['proxmox', 'clusters'],
    queryFn: () => apiGet<ProxmoxCluster[]>('/proxmox/clusters'),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useProxmoxCluster(id: string) {
  return useQuery({
    queryKey: ['proxmox', 'cluster', id],
    queryFn: () => apiGet<ProxmoxCluster>(`/proxmox/clusters/${id}`),
    enabled: !!id,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useProxmoxNodes(clusterId?: string) {
  return useQuery({
    queryKey: ['proxmox', 'nodes', clusterId],
    queryFn: () =>
      apiGet<ProxmoxNode[]>('/proxmox/nodes', clusterId ? { clusterId } : {}),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useProxmoxNode(id: string) {
  return useQuery({
    queryKey: ['proxmox', 'node', id],
    queryFn: () => apiGet<ProxmoxNode>(`/proxmox/nodes/${id}`),
    enabled: !!id,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useProxmoxVMs(nodeId?: string) {
  return useQuery({
    queryKey: ['proxmox', 'vms', nodeId],
    queryFn: () =>
      apiGet<{ items: ProxmoxVM[]; total: number }>('/proxmox/vms', nodeId ? { nodeId } : {}),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useProxmoxVM(id: string) {
  return useQuery({
    queryKey: ['proxmox', 'vm', id],
    queryFn: () => apiGet<ProxmoxVM>(`/proxmox/vms/${id}`),
    enabled: !!id,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useProxmoxPowerAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: ProxmoxPowerAction }) =>
      apiPost<{ success: boolean; message: string }>(`/proxmox/vms/${id}/power`, { action }),
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: ['proxmox', 'vms'] });
      qc.invalidateQueries({ queryKey: ['proxmox', 'vm', variables.id] });
      toast.success(`VM power action (${variables.action}) executed successfully`);
    },
    onError: (error: Error) => {
      toast.error(`Power action failed: ${error.message}`);
    },
  });
}

export function useProxmoxNodeStats(nodeId: string) {
  return useQuery({
    queryKey: ['proxmox', 'node-stats', nodeId],
    queryFn: () => apiGet<ProxmoxNodeStats>(`/proxmox/nodes/${nodeId}/stats`),
    enabled: !!nodeId,
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

export function useSyncProxmox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiPost<{ success: boolean; message: string }>('/proxmox/sync'),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['proxmox', 'clusters'] });
      qc.invalidateQueries({ queryKey: ['proxmox', 'nodes'] });
      qc.invalidateQueries({ queryKey: ['proxmox', 'vms'] });
      toast.success('Proxmox sync initiated');
    },
    onError: (error: Error) => {
      toast.error(`Proxmox sync failed: ${error.message}`);
    },
  });
}
