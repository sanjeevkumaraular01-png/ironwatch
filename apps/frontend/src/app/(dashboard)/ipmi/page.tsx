'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';
import { EmptyState } from '@/components/ui/empty-state';
import { PageLoader } from '@/components/ui/loading-spinner';
import { toast } from 'sonner';
import {
  Server,
  Power,
  RotateCcw,
  Monitor,
  Thermometer,
  Zap,
  Fan,
  Activity,
  RefreshCw,
  Terminal,
  ChevronRight,
} from 'lucide-react';

interface Asset {
  id: string;
  hostname: string;
  ipAddress: string;
  ipmiIp?: string;
  vendor?: string;
  model?: string;
  status: string;
}

interface IpmiStatus {
  powerState: 'on' | 'off' | 'unknown';
  temperature?: number;
  powerConsumption?: number;
  fanSpeeds?: number[];
  cpuUsage?: number;
  memoryUsage?: number;
  lastUpdated?: string;
}

const POWER_ACTIONS = [
  { action: 'power_on', label: 'Power On', icon: Power, color: 'text-green-500' },
  { action: 'power_off', label: 'Power Off', icon: Power, color: 'text-red-500' },
  { action: 'power_cycle', label: 'Power Cycle', icon: RotateCcw, color: 'text-yellow-500' },
  { action: 'reset', label: 'Reset', icon: RotateCcw, color: 'text-orange-500' },
];

export default function IpmiPage() {
  const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null);
  const qc = useQueryClient();

  const { data: assetsData, isLoading } = useQuery({
    queryKey: ['ipmi-assets'],
    queryFn: () => apiGet<{ items: Asset[] }>('/assets', { hasIpmi: true, limit: 100 }),
    staleTime: 30_000,
  });

  const { data: ipmiStatus } = useQuery({
    queryKey: ['ipmi-status', selectedAsset?.id],
    queryFn: () => apiGet<IpmiStatus>(`/ipmi/${selectedAsset!.id}/status`),
    enabled: !!selectedAsset,
    refetchInterval: 15_000,
  });

  const powerAction = useMutation({
    mutationFn: ({ assetId, action }: { assetId: string; action: string }) =>
      apiPost(`/ipmi/${assetId}/power`, { action }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ipmi-status', selectedAsset?.id] });
      toast.success('Power command sent');
    },
    onError: () => toast.error('Failed to execute power command'),
  });

  const assets = assetsData?.items ?? [];

  return (
    <div className="flex h-full gap-5">
      {/* Asset list */}
      <div className="w-72 shrink-0 space-y-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">IPMI</h1>
          <p className="text-sm text-muted-foreground">Out-of-band server management</p>
        </div>

        {isLoading ? (
          <PageLoader />
        ) : assets.length === 0 ? (
          <EmptyState
            icon={Server}
            title="No IPMI assets"
            description="Add assets with IPMI/BMC support to manage them here."
          />
        ) : (
          <div className="space-y-1.5">
            {assets.map((asset) => (
              <button
                key={asset.id}
                onClick={() => setSelectedAsset(asset)}
                className={`w-full rounded-xl border p-3 text-left transition-colors ${
                  selectedAsset?.id === asset.id
                    ? 'border-primary bg-primary/5'
                    : 'border-border bg-card hover:bg-accent/40'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Server className="h-4 w-4 text-muted-foreground shrink-0" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">{asset.hostname}</p>
                      <p className="truncate text-xs text-muted-foreground">{asset.ipmiIp || asset.ipAddress}</p>
                    </div>
                  </div>
                  <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Detail panel */}
      <div className="flex-1 min-w-0">
        {!selectedAsset ? (
          <div className="flex h-full items-center justify-center">
            <EmptyState
              icon={Monitor}
              title="Select a server"
              description="Choose a server from the list to view IPMI details and controls."
            />
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-foreground">{selectedAsset.hostname}</h2>
                <p className="text-sm text-muted-foreground">
                  {selectedAsset.vendor} {selectedAsset.model} · {selectedAsset.ipmiIp || selectedAsset.ipAddress}
                </p>
              </div>
              <button
                onClick={() => qc.invalidateQueries({ queryKey: ['ipmi-status', selectedAsset.id] })}
                className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-accent"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
            </div>

            {/* Power state */}
            <div className="rounded-xl border border-border bg-card p-5">
              <h3 className="mb-4 text-sm font-semibold text-foreground">Power Control</h3>
              <div className="mb-5 flex items-center gap-3">
                <div className={`h-3 w-3 rounded-full ${
                  ipmiStatus?.powerState === 'on' ? 'bg-green-500' :
                  ipmiStatus?.powerState === 'off' ? 'bg-red-500' : 'bg-yellow-500'
                }`} />
                <span className="text-sm font-medium text-foreground capitalize">
                  {ipmiStatus?.powerState ?? 'Unknown'}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {POWER_ACTIONS.map(({ action, label, icon: Icon, color }) => (
                  <button
                    key={action}
                    onClick={() => {
                      if (confirm(`Execute "${label}" on ${selectedAsset.hostname}?`)) {
                        powerAction.mutate({ assetId: selectedAsset.id, action });
                      }
                    }}
                    disabled={powerAction.isPending}
                    className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm hover:bg-accent transition-colors disabled:opacity-60"
                  >
                    <Icon className={`h-3.5 w-3.5 ${color}`} />
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Sensors */}
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <MetricCard
                icon={Thermometer}
                label="Temperature"
                value={ipmiStatus?.temperature != null ? `${ipmiStatus.temperature}°C` : '—'}
                color="text-orange-500"
              />
              <MetricCard
                icon={Zap}
                label="Power Draw"
                value={ipmiStatus?.powerConsumption != null ? `${ipmiStatus.powerConsumption}W` : '—'}
                color="text-yellow-500"
              />
              <MetricCard
                icon={Fan}
                label="Fan Speed"
                value={ipmiStatus?.fanSpeeds?.[0] != null ? `${ipmiStatus.fanSpeeds[0]} RPM` : '—'}
                color="text-blue-500"
              />
              <MetricCard
                icon={Activity}
                label="CPU Usage"
                value={ipmiStatus?.cpuUsage != null ? `${ipmiStatus.cpuUsage}%` : '—'}
                color="text-primary"
              />
            </div>

            {/* Console link */}
            <div className="rounded-xl border border-border bg-card p-5">
              <h3 className="mb-3 text-sm font-semibold text-foreground">Remote Access</h3>
              <div className="flex gap-2">
                <a
                  href={`http://${selectedAsset.ipmiIp || selectedAsset.ipAddress}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
                >
                  <Monitor className="h-3.5 w-3.5" />
                  Open BMC Web UI
                </a>
                <button
                  onClick={() =>
                    toast.info(
                      `IPMI Shell (SOL) requires an SSH client. Run: ipmitool -I lanplus -H ${selectedAsset.ipmiIp || selectedAsset.ipAddress} -U <user> sol activate`,
                      { duration: 8000 },
                    )
                  }
                  className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-accent"
                >
                  <Terminal className="h-3.5 w-3.5" />
                  IPMI Shell
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function MetricCard({ icon: Icon, label, value, color }: { icon: typeof Server; label: string; value: string; color: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="mb-2 flex items-center gap-2">
        <Icon className={`h-4 w-4 ${color}`} />
        <span className="text-xs text-muted-foreground">{label}</span>
      </div>
      <p className="text-xl font-bold text-foreground">{value}</p>
    </div>
  );
}
