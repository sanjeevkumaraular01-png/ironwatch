'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';

interface Health {
  health: string | null;
  state: string | null;
}

export interface HwInventory {
  collectedAt: string;
  errors: Record<string, string>;
  system:
    | (Health & {
        manufacturer: string | null;
        model: string | null;
        sku: string | null;
        serialNumber: string | null;
        uuid: string | null;
        assetTag: string | null;
        hostName: string | null;
        biosVersion: string | null;
        powerState: string | null;
        processorCount: number | null;
        processorModel: string | null;
        totalMemoryGiB: number | null;
      })
    | null;
  processors: (Health & { id: string; socket: string | null; manufacturer: string | null; model: string | null; cores: number | null; threads: number | null; maxSpeedMHz: number | null; generation?: string | null })[];
  memory: (Health & {
    id: string;
    slot: string;
    populated: boolean;
    sizeGiB: number | null;
    type: string | null;
    moduleType: string | null;
    speedMTs: number | null;
    manufacturer: string | null;
    partNumber: string | null;
    serialNumber: string | null;
    rankCount: number | null;
    ecc: string | null;
  })[];
  memorySummary: string | null;
  controllers: (Health & { id: string; name: string | null; model: string | null; firmware: string | null })[];
  drives: (Health & {
    id: string;
    name: string | null;
    model: string | null;
    manufacturer: string | null;
    capacityGB: number | null;
    mediaType: string | null;
    protocol: string | null;
    serialNumber: string | null;
    firmware: string | null;
    lifeLeftPercent: number | null;
    failurePredicted?: boolean | null;
  })[];
  network: (Health & { id: string; name: string | null; mac: string | null; speedMbps: number | null; linkStatus: string | null; ipv4: string[]; vlanIds?: number[] })[];
  powerSupplies: (Health & { name: string | null; model: string | null; manufacturer: string | null; capacityW: number | null; serialNumber: string | null; firmware: string | null })[];
  firmware: { id?: string | null; name: string; version: string | null; updateable: boolean | null; state?: 'installed' | 'previous' | 'available' }[];
  /** GPUs (from the Processors collection or the PCIe list) and every PCIe device; older inventories lack both */
  gpus?: (Health & { id: string; name: string | null; manufacturer: string | null; model: string | null; memoryGiB: number | null; firmware: string | null; serialNumber: string | null; partNumber: string | null; slot: string | null; source: 'processor' | 'pcie' })[];
  pcieDevices?: (Health & { id: string; name: string | null; manufacturer: string | null; model: string | null; vendorId: string | null; deviceId: string | null; deviceClass: string | null; slot: string | null; firmware: string | null; serialNumber: string | null; partNumber: string | null })[];
  /** RAID volumes (logical drives); older inventories do not have them */
  volumes?: (Health & { id: string; name: string | null; raidType: string | null; capacityGB: number | null; driveIds: string[]; controller: string | null })[];
  board?: { manufacturer: string | null; model: string | null; serialNumber: string | null; partNumber: string | null; assetTag: string | null; bmcFirmware: string | null; bmcModel: string | null } | null;
}

export function useInventory(assetId: string) {
  return useQuery({
    queryKey: ['inventory', assetId],
    queryFn: () => apiGet<HwInventory | null>(`/assets/${assetId}/inventory`),
    enabled: !!assetId,
    staleTime: 60_000,
  });
}

export function useRefreshInventory(assetId: string) {
  const qc = useQueryClient();
  return useMutation({
    // Old BMCs (iDRAC7/8) can take minutes to answer every section; the server allows up to 5 min
    mutationFn: () => apiPost<HwInventory>(`/assets/${assetId}/inventory/refresh`, undefined, { timeout: 290_000 }),
    onSuccess: (data) => {
      qc.setQueryData(['inventory', assetId], data);
      qc.invalidateQueries({ queryKey: ['asset', assetId] });
      qc.invalidateQueries({ queryKey: ['inventory-history', assetId] });
    },
  });
}

/** One hardware difference found between two reads of the same server. */
export interface InventoryChange {
  component: 'Memory' | 'Processor' | 'GPU' | 'Drive' | 'Power supply' | 'Network' | 'Firmware' | 'Board';
  action: 'added' | 'removed' | 'replaced' | 'changed';
  item: string;
  before: string | null;
  after: string | null;
}

export interface InventoryRevision {
  id: string;
  collectedAt: string;
  /** The first read of this server: the starting point */
  baseline: boolean;
  changes: InventoryChange[];
}

export function useInventoryHistory(assetId: string, enabled = true) {
  return useQuery({
    queryKey: ['inventory-history', assetId],
    queryFn: () => apiGet<InventoryRevision[]>(`/assets/${assetId}/inventory/history`),
    enabled: !!assetId && enabled,
    staleTime: 60_000,
  });
}
