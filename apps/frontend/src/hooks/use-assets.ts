'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost, apiPatch, apiDelete } from '@/lib/api';

export type AssetStatus = 'ONLINE' | 'OFFLINE' | 'DEGRADED' | 'CRITICAL' | 'MAINTENANCE' | 'UNKNOWN';
export type AssetType = 'SERVER' | 'BMC' | 'OPENBMC' | 'IDRAC' | 'ILO' | 'VMWARE_HOST' | 'PROXMOX_NODE' | 'STORAGE' | 'SWITCH' | 'PDU' | 'UPS' | 'BLADE_CHASSIS' | 'UNKNOWN';

export interface Asset {
  id: string;
  hostname: string;
  displayName?: string;
  ipAddress: string;
  ipmiAddress?: string;
  /** DC agent that reaches this BMC on a private data-center network */
  agentId?: string | null;
  agent?: { id: string; name: string; location: string | null } | null;
  type: AssetType;
  vendor?: string;
  model?: string;
  serialNumber?: string;
  status: AssetStatus;
  datacenter?: string;
  rack?: string;
  rackUnit?: string | number;
  heightU?: number | null;
  assetTag?: string | null;
  purchaseDate?: string | null;
  warrantyExpiry?: string | null;
  tags: string[];
  lastSeen?: string;
  lastSeenAt?: string;
  biosVersion?: string;
  firmwareVersion?: string;
  createdAt: string;
  updatedAt: string;
  orgId: string;
  metadata?: Record<string, unknown>;
  credentials?: {
    ipmiUsername?: string;
    sshUsername?: string;
    redfishUsername?: string;
  };
}

export interface AssetStats {
  total: number;
  online: number;
  offline: number;
  degraded: number;
  critical: number;
  maintenance: number;
  unknown: number;
  activeAlerts: number;
}

export interface AssetFilters {
  status?: AssetStatus;
  type?: AssetType;
  /** Devices menu group */
  category?: 'servers' | 'blades' | 'network' | 'power' | 'storage';
  datacenter?: string;
  vendor?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export interface CreateAssetDto {
  hostname: string;
  ipAddress: string;
  ipmiAddress?: string;
  agentId?: string;
  type: AssetType;
  vendor?: string;
  model?: string;
  serialNumber?: string;
  datacenter?: string;
  rack?: string;
  rackUnit?: string | number;
  tags?: string[];
}

function normalizeAsset(a: Record<string, unknown>): Asset {
  // The API sends lastSeenAt; pages read lastSeen
  return { ...a, type: (a.type ?? a.assetType) as AssetType, lastSeen: (a.lastSeen ?? a.lastSeenAt) as string | undefined } as Asset;
}

export function useAssets(filters: AssetFilters = {}) {
  const { type, ...rest } = filters;
  const params = { ...rest, ...(type && { type }) } as Record<string, unknown>;
  return useQuery({
    queryKey: ['assets', filters],
    queryFn: async () => {
      const res = await apiGet<{ items: Record<string, unknown>[]; total: number; page: number; totalPages: number }>('/assets', params);
      return { ...res, items: (res.items ?? []).map(normalizeAsset) };
    },
    staleTime: 30_000,
  });
}

export function useAsset(id: string) {
  return useQuery({
    queryKey: ['asset', id],
    queryFn: async () => normalizeAsset(await apiGet<Record<string, unknown>>(`/assets/${id}`) as Record<string, unknown>) as Asset,
    enabled: !!id,
    staleTime: 15_000,
  });
}

export function useAssetStats() {
  return useQuery({
    queryKey: ['asset-stats'],
    queryFn: async (): Promise<AssetStats> => {
      const raw = await apiGet<{ total: number; byStatus?: Record<string, number>; activeAlerts?: number }>('/assets/stats');
      const s = raw.byStatus ?? {};
      return {
        total: raw.total ?? 0,
        online: s.ONLINE ?? 0,
        offline: s.OFFLINE ?? 0,
        degraded: s.DEGRADED ?? 0,
        critical: s.CRITICAL ?? 0,
        maintenance: s.MAINTENANCE ?? 0,
        unknown: s.UNKNOWN ?? 0,
        activeAlerts: raw.activeAlerts ?? 0,
      };
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useAssetMetrics(assetId: string, type: string, hours = 24) {
  return useQuery({
    queryKey: ['asset-metrics', assetId, type, hours],
    queryFn: () =>
      apiGet<{ items: Array<{ timestamp: string; value: number }> }>(
        `/monitoring/assets/${assetId}/metrics`,
        { type: type.toUpperCase(), from: new Date(Date.now() - hours * 3600_000).toISOString() },
      ).then((res) => res.items ?? []),
    enabled: !!assetId && !!type,
    staleTime: 60_000,
  });
}

export function useAssetSensors(assetId: string) {
  return useQuery({
    queryKey: ['asset-sensors', assetId],
    queryFn: () => apiGet<Array<{ name: string; value: string; unit: string; status: string }>>(`/ipmi/${assetId}/sensors`),
    enabled: !!assetId,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export interface SelEntry {
  id: string;
  timestamp: string;
  sensorType: string;
  sensorName: string;
  eventDescription: string;
  eventDirection: string;
  severity?: string;
}

/** The BMC's own hardware event log (SEL), read live via IPMI or Redfish. */
export function useAssetSel(assetId: string) {
  return useQuery({
    queryKey: ['asset-sel', assetId],
    queryFn: () => apiGet<SelEntry[]>(`/ipmi/${assetId}/sel`),
    enabled: !!assetId,
    staleTime: 60_000,
    retry: false,
  });
}

export function useAssetEvents(assetId: string) {
  return useQuery({
    queryKey: ['asset-events', assetId],
    queryFn: () =>
      apiGet<{ items: Array<{ id: string; source?: string; eventType?: string; message: string; severity: string; occurredAt?: string; createdAt: string }> }>(
        `/event-logs/assets/${assetId}`,
      ).then((res) => (res.items ?? []).map((e) => ({
        id: e.id,
        type: e.source ?? e.eventType ?? 'SYSTEM',
        message: e.message,
        severity: e.severity,
        timestamp: e.occurredAt ?? e.createdAt,
      }))),
    enabled: !!assetId,
    staleTime: 30_000,
  });
}

export function useAssetFirmware(assetId: string) {
  return useQuery({
    queryKey: ['asset-firmware', assetId],
    queryFn: () =>
      apiGet<{ items: Array<{ id: string; component: string; version: string; status: string; createdAt: string }> }>(
        `/firmware/assets/${assetId}`,
      ).then((res) => {
        const items = res.items ?? [];
        const current: Record<string, string> = {};
        items
          .filter((u) => u.status === 'COMPLETED' || u.status === 'INSTALLED')
          .forEach((u) => { if (u.component) current[u.component] = u.version; });
        return {
          current,
          history: items.map((u) => ({
            component: u.component ?? 'Unknown',
            version: u.version ?? '',
            status: u.status?.toLowerCase() === 'completed' ? 'success'
              : u.status?.toLowerCase() === 'failed' ? 'failed' : u.status?.toLowerCase() ?? 'pending',
            installedAt: u.createdAt,
          })),
        };
      }),
    enabled: !!assetId,
    staleTime: 300_000,
  });
}

export function useCreateAsset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateAssetDto) => apiPost<Asset>('/assets', data),
    onMutate: async (data) => {
      await qc.cancelQueries({ queryKey: ['assets'] });
      const snapshot = qc.getQueriesData<{ items: Asset[]; total: number; totalPages: number }>({ queryKey: ['assets'] });
      const optimistic: Asset = {
        id: `tmp-${Date.now()}`,
        hostname: data.hostname,
        ipAddress: data.ipAddress,
        ipmiAddress: data.ipmiAddress,
        type: data.type,
        vendor: data.vendor,
        model: data.model,
        status: 'UNKNOWN',
        tags: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        orgId: '',
      };
      qc.setQueriesData<{ items: Asset[]; total: number; totalPages: number }>(
        { queryKey: ['assets'] },
        (old) => old ? { ...old, items: [optimistic, ...old.items], total: old.total + 1 } : old,
      );
      return { snapshot };
    },
    onError: (_err, _vars, ctx) => {
      ctx?.snapshot?.forEach(([key, val]) => qc.setQueryData(key, val));
    },
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['assets'] });
      qc.invalidateQueries({ queryKey: ['asset-stats'] });
    },
  });
}

export function useUpdateAsset(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Partial<CreateAssetDto>) => apiPatch<Asset>(`/assets/${id}`, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['assets'] });
      qc.invalidateQueries({ queryKey: ['asset', id] });
    },
  });
}

export function useDeleteAsset() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete<void>(`/assets/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['assets'] });
      qc.invalidateQueries({ queryKey: ['asset-stats'] });
    },
  });
}

const POWER_ACTION_MAP: Record<string, string> = {
  on: 'power_on',
  off: 'power_off',
  cycle: 'power_cycle',
  reset: 'reset',
  nmi: 'reset',
};

export function useAssetPowerAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ assetId, action }: { assetId: string; action: 'on' | 'off' | 'cycle' | 'reset' | 'nmi' }) =>
      apiPost<{ success: boolean; message: string; pending?: boolean }>(`/ipmi/${assetId}/power`, {
        action: POWER_ACTION_MAP[action] ?? action,
      }),
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: ['asset', variables.assetId] });
      qc.invalidateQueries({ queryKey: ['assets'] });
    },
  });
}
