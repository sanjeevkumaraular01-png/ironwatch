'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, apiGet, apiPost } from '@/lib/api';

export type Health = 'OK' | 'Warning' | 'Critical' | 'Unknown';
export type DriveKind = 'NVMe' | 'SSD' | 'HDD' | 'Unknown';
export type WarrantyBucket = 'expired' | 'expiring30' | 'expiring90' | 'expiring365' | 'active' | 'unknown';

export interface FleetRow {
  id: string;
  hostname: string;
  ipAddress: string | null;
  bmcAddress: string | null;
  vendor: string | null;
  model: string | null;
  serialNumber: string | null;
  assetTag: string | null;
  assetType: string;
  status: string;
  datacenter: string | null;
  rack: string | null;
  rackUnit: string | null;
  heightU: number | null;
  purchaseDate: string | null;
  warrantyExpiry: string | null;
  warranty: WarrantyBucket;
  tags: string[];
  hasInventory: boolean;
  inventoryAt: string | null;
  cpuModel: string | null;
  cpuVendor: string | null;
  cpuGeneration: string | null;
  sockets: number;
  cores: number;
  threads: number;
  cpuMHz: number | null;
  ramGiB: number;
  ramType: string | null;
  ramSpeedMTs: number | null;
  dimmSlots: number;
  dimmsPopulated: number;
  dimmsEmpty: number;
  largestDimmGiB: number | null;
  storageGB: number;
  driveCount: number;
  drives: Record<DriveKind, number>;
  raid: string[];
  controllers: string[];
  nicCount: number;
  nicsUp: number;
  biosVersion: string | null;
  bmcFirmware: string | null;
  boardModel: string | null;
  boardSerial: string | null;
  health: Health;
  problems: string[];
}

export interface SyncState {
  running: boolean;
  total: number;
  done: number;
  failed: number;
  startedAt: string | null;
  finishedAt: string | null;
  errors: Array<{ hostname: string; message: string }>;
}

export interface FleetSummary {
  servers: number;
  withInventory: number;
  withRedfish: number;
  sockets: number;
  cores: number;
  threads: number;
  ramGiB: number;
  dimmSlots: number;
  dimmsPopulated: number;
  storageTB: number;
  driveCount: number;
  drives: Record<DriveKind, number>;
  health: Record<Health, number>;
  warranty: Record<WarrantyBucket, number>;
  status: Record<string, number>;
  vendors: Array<{ name: string; value: number }>;
  models: Array<{ name: string; value: number }>;
  cpuGenerations: Array<{ name: string; value: number }>;
  datacenters: Array<{ name: string; value: number }>;
  lastInventoryAt: string | null;
  attention: Array<{ id: string; hostname: string; health: Health; problems: string[] }>;
  sync: SyncState;
}

export interface FleetFilters {
  search?: string;
  datacenter?: string;
  rack?: string;
  vendor?: string;
  model?: string;
  cpu?: string;
  ramMinGiB?: number;
  ramMaxGiB?: number;
  storageType?: 'NVMe' | 'SSD' | 'HDD';
  health?: Health;
  warranty?: WarrantyBucket;
}

export interface Capacity {
  memory: {
    installedGiB: number;
    dimmSlots: number;
    dimmsPopulated: number;
    expandableGiB: number;
    emptySlots: number;
    perServer: Array<{ id: string; hostname: string; installedGiB: number; emptySlots: number; dimmGiB: number | null; maxGiB: number }>;
  };
  storage: { rawTB: number; inVolumesTB: number; unassignedTB: number; serversWithVolumes: number; note: string };
  racks: {
    sizeU: number;
    serversWithoutRack: number;
    items: Array<{ datacenter: string; rack: string; capacityU: number; usedU: number; freeU: number; servers: number; assumedUnits: number; percent: number }>;
  };
  forecast:
    | { ready: false; snapshots: number; spanDays: number; message: string }
    | {
        ready: true;
        snapshots: number;
        spanDays: number;
        metrics: Record<'servers' | 'cores' | 'ramGiB' | 'storageTB', { current: number; perMonth: number; d30: number; d60: number; d90: number }>;
      };
}

export const clean = (f: FleetFilters) => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined && v !== '' && v !== null));

export function useFleetSummary() {
  return useQuery({
    queryKey: ['fleet', 'summary'],
    queryFn: () => apiGet<FleetSummary>('/inventory/summary'),
    refetchInterval: (q) => (q.state.data?.sync.running ? 3000 : 60_000),
  });
}

export function useFleetServers(filters: FleetFilters) {
  return useQuery({
    queryKey: ['fleet', 'servers', filters],
    queryFn: () => apiGet<{ items: FleetRow[]; total: number }>('/inventory/servers', clean(filters)),
  });
}

export function useFleetFilterOptions() {
  return useQuery({
    queryKey: ['fleet', 'filters'],
    queryFn: () => apiGet<{ datacenters: string[]; racks: string[]; vendors: string[]; models: string[]; cpus: string[] }>('/inventory/filters'),
    staleTime: 5 * 60_000,
  });
}

export function useCapacity() {
  return useQuery({ queryKey: ['fleet', 'capacity'], queryFn: () => apiGet<Capacity>('/inventory/capacity') });
}

export function useSyncAll() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiPost<SyncState>('/inventory/sync'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fleet'] }),
  });
}

/** Downloads a report file (PDF, Excel or CSV) with the user's session. */
export async function downloadReport(type: 'servers' | 'memory' | 'storage' | 'assets', format: 'pdf' | 'xlsx' | 'csv', filters: FleetFilters) {
  const res = await api.get(`/inventory/reports/${type}`, { params: { ...clean(filters), format }, responseType: 'blob', timeout: 120_000 });
  const disposition = String(res.headers['content-disposition'] ?? '');
  const name = disposition.match(/filename="([^"]+)"/)?.[1] ?? `ironwatch-${type}-report.${format}`;
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const gb = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)} TB` : `${Math.round(n)} GB`);
export const ramText = (gib: number) => (gib >= 1024 ? `${(gib / 1024).toFixed(gib >= 10_240 ? 0 : 1)} TB` : `${Math.round(gib)} GB`);
export const WARRANTY_LABEL: Record<WarrantyBucket, string> = {
  expired: 'Expired',
  expiring30: '≤ 30 days',
  expiring90: '≤ 90 days',
  expiring365: '≤ 1 year',
  active: 'Active',
  unknown: 'Not entered',
};

export interface FirmwareGap {
  model: string;
  component: 'BIOS' | 'BMC';
  newest: string;
  servers: number;
  behind: Array<{ id: string; hostname: string; version: string }>;
}

export interface DiskRisk {
  assetId: string;
  hostname: string;
  datacenter: string | null;
  rack: string | null;
  level: 'critical' | 'warning';
  reason: string;
  drive: { id: string; name: string | null; model: string | null; serialNumber: string | null; capacityGB: number | null; mediaType: string | null; lifeLeftPercent: number | null };
}

/** Disks that are failing or wearing out, from the latest inventory of every server. */
export function useDiskRisks() {
  return useQuery({ queryKey: ['fleet', 'disk-risks'], queryFn: () => apiGet<DiskRisk[]>('/inventory/disk-risks'), refetchInterval: 5 * 60_000 });
}

export function useFirmwareGaps() {
  return useQuery({ queryKey: ['fleet', 'firmware'], queryFn: () => apiGet<FirmwareGap[]>('/inventory/firmware') });
}
