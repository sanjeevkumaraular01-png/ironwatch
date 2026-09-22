'use client';

import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';

export type HealthStatus = 'HEALTHY' | 'DEGRADED' | 'CRITICAL' | 'UNKNOWN' | 'OFFLINE';

export interface MetricDataPoint {
  timestamp: string;
  value: number;
}

export interface AssetHealthSummary {
  assetId: string;
  hostname?: string;
  status: HealthStatus;
  lastSeen?: string;
}

export interface IpmiSensor {
  name: string;
  sensorId: number;
  type: string;
  value: number | string;
  unit: string;
  status: 'OK' | 'WARNING' | 'CRITICAL' | 'NOT_READABLE';
  lowerCritical?: number;
  lowerWarning?: number;
  upperWarning?: number;
  upperCritical?: number;
}

export interface IpmiSelEntry {
  id: number;
  timestamp: string;
  sensor: string;
  description: string;
  direction: 'ASSERTION' | 'DEASSERTION';
  type: string;
}

export interface RedfishHealthResponse {
  status: HealthStatus;
  health: string;
  state: string;
  components: Array<{
    name: string;
    type: string;
    health: string;
    state: string;
  }>;
}

export interface RedfishPowerResponse {
  powerState: 'On' | 'Off' | 'Unknown';
  powerConsumedWatts?: number;
  powerCapacityWatts?: number;
  powerSupplies: Array<{
    name: string;
    status: string;
    powerInputWatts?: number;
    powerOutputWatts?: number;
    lastPowerOutputWatts?: number;
  }>;
}

export function useAssetMetrics(
  assetId: string,
  metricType?: string,
  from?: string,
  to?: string,
) {
  return useQuery({
    queryKey: ['monitoring', 'metrics', assetId, metricType, from, to],
    queryFn: () =>
      apiGet<MetricDataPoint[]>(`/monitoring/assets/${assetId}/metrics`, {
        ...(metricType && { metricType }),
        ...(from && { from }),
        ...(to && { to }),
      }),
    enabled: !!assetId,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useAssetLatestReadings(assetId: string) {
  return useQuery({
    queryKey: ['monitoring', 'latest', assetId],
    queryFn: () =>
      apiGet<Record<string, { value: number | string; unit: string; timestamp: string }>>(
        `/monitoring/assets/${assetId}/latest`,
      ),
    enabled: !!assetId,
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

export function useSystemHealth() {
  return useQuery({
    queryKey: ['monitoring', 'health'],
    queryFn: () => apiGet<AssetHealthSummary[]>('/monitoring/health'),
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}

export function useIpmiSensors(assetId: string) {
  return useQuery({
    queryKey: ['ipmi', 'sensors', assetId],
    queryFn: () => apiGet<IpmiSensor[]>(`/ipmi/assets/${assetId}/sensors`),
    enabled: !!assetId,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useIpmiSel(assetId: string, limit = 100) {
  return useQuery({
    queryKey: ['ipmi', 'sel', assetId, limit],
    queryFn: () => apiGet<IpmiSelEntry[]>(`/ipmi/assets/${assetId}/sel`, { limit }),
    enabled: !!assetId,
    staleTime: 60_000,
  });
}

export function useRedfishHealth(assetId: string) {
  return useQuery({
    queryKey: ['redfish', 'health', assetId],
    queryFn: () => apiGet<RedfishHealthResponse>(`/redfish/assets/${assetId}/health`),
    enabled: !!assetId,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });
}

export function useRedfishPower(assetId: string) {
  return useQuery({
    queryKey: ['redfish', 'power', assetId],
    queryFn: () => apiGet<RedfishPowerResponse>(`/redfish/assets/${assetId}/power`),
    enabled: !!assetId,
    staleTime: 15_000,
    refetchInterval: 30_000,
  });
}
