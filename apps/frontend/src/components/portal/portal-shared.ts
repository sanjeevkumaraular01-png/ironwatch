'use client';

import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';

export interface PortalMe {
  email: string;
  username: string;
  provider: string | null;
  customer: { name: string; permissions: string[] } | null;
  role: string | null;
}

export function usePortalMe() {
  return useQuery({ queryKey: ['portal-me'], queryFn: () => apiGet<PortalMe>('/portal/me'), staleTime: 60_000 });
}

export interface PortalServer {
  id: string;
  hostname: string;
  ipAddress: string | null;
  status: string;
  vendor: string | null;
  model: string | null;
  serialNumber: string | null;
  datacenter: string | null;
  lastSeenAt: string | null;
  suspendedAt: string | null;
  suspendReason: string | null;
  hardware: { cpu: string | null; cores: number | null; ramGB: number | null; memory: string | null; storageGB: number | null; drives: number; health: string | null } | null;
}

export const STATUS: Record<string, { dot: string; text: string; label: string }> = {
  ONLINE: { dot: 'bg-emerald-500 text-emerald-500', text: 'text-emerald-400', label: 'Online' },
  OFFLINE: { dot: 'bg-slate-500 text-slate-500', text: 'text-slate-400', label: 'Offline' },
  DEGRADED: { dot: 'bg-amber-500 text-amber-500', text: 'text-amber-400', label: 'Degraded' },
  CRITICAL: { dot: 'bg-red-500 text-red-500', text: 'text-red-400', label: 'Critical' },
  MAINTENANCE: { dot: 'bg-indigo-500 text-indigo-500', text: 'text-indigo-400', label: 'Maintenance' },
  UNKNOWN: { dot: 'bg-slate-500 text-slate-500', text: 'text-slate-400', label: 'Unknown' },
};

export const gb = (n: number | null) => (n == null ? '—' : n >= 1000 ? `${(n / 1000).toFixed(1)} TB` : `${n} GB`);
