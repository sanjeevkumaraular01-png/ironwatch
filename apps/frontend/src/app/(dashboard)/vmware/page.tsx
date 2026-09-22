'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';
import { EmptyState } from '@/components/ui/empty-state';
import { PageLoader } from '@/components/ui/loading-spinner';
import { toast } from 'sonner';
import { formatDistanceToNow } from 'date-fns';
import {
  Cloud,
  Monitor,
  Power,
  RefreshCw,
  Play,
  Square,
  PauseCircle,
  X,
  Cpu,
  MemoryStick,
  ChevronRight,
} from 'lucide-react';

interface EsxiHost {
  id: string;
  hostname: string;
  ipAddress: string;
  version: string;
  status: 'connected' | 'disconnected' | 'notResponding';
  cpuUsageMhz: number;
  cpuTotalMhz: number;
  memoryUsageMb: number;
  memoryTotalMb: number;
  vmCount: number;
  datastores: number;
  lastSeen?: string;
}

interface VirtualMachine {
  id: string;
  name: string;
  hostId: string;
  hostName: string;
  powerState: 'poweredOn' | 'poweredOff' | 'suspended';
  guestOs?: string;
  cpuCount: number;
  memoryMb: number;
  ipAddress?: string;
  toolsStatus?: string;
  uptimeSeconds?: number;
}

export default function VMwarePage() {
  const [selectedHostId, setSelectedHostId] = useState<string | null>(null);
  const [slideOverVm, setSlideOverVm] = useState<VirtualMachine | null>(null);
  const qc = useQueryClient();

  const { data: hostsData, isLoading: hostsLoading } = useQuery({
    queryKey: ['vmware-hosts'],
    queryFn: () => apiGet<{ items: EsxiHost[] }>('/vmware/hosts'),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  const { data: vmsData, isLoading: vmsLoading } = useQuery({
    queryKey: ['vmware-vms', selectedHostId],
    queryFn: () =>
      selectedHostId
        ? apiGet<{ items: VirtualMachine[] }>(`/vmware/hosts/${selectedHostId}/vms`)
        : Promise.resolve({ items: [] as VirtualMachine[] }),
    staleTime: 15_000,
    refetchInterval: 30_000,
  });

  const VM_POWER_MAP: Record<string, string> = { on: 'powerOn', off: 'powerOff', suspend: 'suspend', reset: 'reset' };

  const powerAction = useMutation({
    mutationFn: ({ vmId, action }: { vmId: string; action: string }) =>
      apiPost(`/vmware/vms/${vmId}/power`, { action: VM_POWER_MAP[action] ?? action }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: ['vmware-vms'] });
      toast.success(`VM power ${vars.action} sent`);
    },
    onError: () => toast.error('Power action failed'),
  });

  const hosts = hostsData?.items ?? [];
  const filteredVms = vmsData?.items ?? [];

  const cpuPct = (host: EsxiHost) => host.cpuTotalMhz > 0 ? Math.round((host.cpuUsageMhz / host.cpuTotalMhz) * 100) : 0;
  const memPct = (host: EsxiHost) => host.memoryTotalMb > 0 ? Math.round((host.memoryUsageMb / host.memoryTotalMb) * 100) : 0;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-foreground">VMware</h1>
        <p className="text-sm text-muted-foreground">Manage ESXi hosts and virtual machines</p>
      </div>

      {hostsLoading ? (
        <PageLoader />
      ) : hosts.length === 0 ? (
        <EmptyState icon={Cloud} title="No ESXi hosts" description="Add VMware ESXi hosts to manage them here." />
      ) : (
        <>
          {/* ESXi Hosts */}
          <div className="rounded-xl border border-border bg-card p-5">
            <h2 className="mb-4 text-sm font-semibold text-foreground">ESXi Hosts ({hosts.length})</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {hosts.map((host) => (
                <button
                  key={host.id}
                  onClick={() => setSelectedHostId(host.id === selectedHostId ? null : host.id)}
                  className={`flex flex-col gap-3 rounded-xl border p-4 text-left transition-colors ${
                    selectedHostId === host.id
                      ? 'border-primary/50 bg-primary/5'
                      : 'border-border hover:bg-accent/50'
                  }`}
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-2">
                      <Cloud className="h-4 w-4 text-orange-500" />
                      <div>
                        <p className="font-medium text-foreground">{host.hostname}</p>
                        <p className="text-xs text-muted-foreground">{host.ipAddress} &bull; ESXi {host.version}</p>
                      </div>
                    </div>
                    <div className={`h-2 w-2 rounded-full ${
                      host.status === 'connected' ? 'bg-green-500' :
                      host.status === 'disconnected' ? 'bg-red-500' : 'bg-yellow-500'
                    }`} />
                  </div>

                  <div className="space-y-1.5">
                    <UsageBar label="CPU" pct={cpuPct(host)} detail={`${host.cpuUsageMhz} / ${host.cpuTotalMhz} MHz`} />
                    <UsageBar label="Mem" pct={memPct(host)} detail={`${Math.round(host.memoryUsageMb / 1024)} / ${Math.round(host.memoryTotalMb / 1024)} GB`} />
                  </div>

                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1"><Monitor className="h-3 w-3" /> {host.vmCount} VMs</span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* VMs Table */}
          <div className="rounded-xl border border-border bg-card p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">
                Virtual Machines
                {selectedHostId && (
                  <span className="ml-2 text-xs text-muted-foreground">
                    (filtered to {hosts.find((h) => h.id === selectedHostId)?.hostname})
                  </span>
                )}
                {selectedHostId && (
                  <button onClick={() => setSelectedHostId(null)} className="ml-2 text-xs text-primary hover:underline">
                    Show all
                  </button>
                )}
              </h2>
            </div>
            {vmsLoading ? (
              <PageLoader />
            ) : filteredVms.length === 0 ? (
              <EmptyState icon={Monitor} title="No VMs found" description="No virtual machines are configured on the selected host." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border bg-muted/40">
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">Name</th>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">Host</th>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">Guest OS</th>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">CPU / Mem</th>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">IP</th>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">Power State</th>
                      <th className="px-4 py-3 text-right font-medium text-muted-foreground">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredVms.map((vm) => (
                      <tr
                        key={vm.id}
                        className="group hover:bg-accent/30 transition-colors cursor-pointer"
                        onClick={() => setSlideOverVm(vm)}
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <Monitor className="h-3.5 w-3.5 text-orange-400" />
                            <span className="font-medium text-foreground">{vm.name}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{vm.hostName}</td>
                        <td className="px-4 py-3 text-muted-foreground">{vm.guestOs || '—'}</td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {vm.cpuCount} vCPU / {Math.round(vm.memoryMb / 1024)} GB
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-muted-foreground">{vm.ipAddress || '—'}</td>
                        <td className="px-4 py-3">
                          <VmPowerBadge state={vm.powerState} />
                        </td>
                        <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            {vm.powerState !== 'poweredOn' && (
                              <button
                                onClick={() => powerAction.mutate({ vmId: vm.id, action: 'on' })}
                                className="rounded-md p-1.5 text-green-500 hover:bg-green-500/10 transition-colors"
                                title="Power On"
                              >
                                <Play className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {vm.powerState === 'poweredOn' && (
                              <>
                                <button
                                  onClick={() => powerAction.mutate({ vmId: vm.id, action: 'off' })}
                                  className="rounded-md p-1.5 text-red-500 hover:bg-red-500/10 transition-colors"
                                  title="Power Off"
                                >
                                  <Square className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  onClick={() => powerAction.mutate({ vmId: vm.id, action: 'suspend' })}
                                  className="rounded-md p-1.5 text-yellow-500 hover:bg-yellow-500/10 transition-colors"
                                  title="Suspend"
                                >
                                  <PauseCircle className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  onClick={() => powerAction.mutate({ vmId: vm.id, action: 'reset' })}
                                  className="rounded-md p-1.5 text-blue-500 hover:bg-blue-500/10 transition-colors"
                                  title="Reset"
                                >
                                  <RefreshCw className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* VM Details slide-over */}
      {slideOverVm && (
        <>
          <div
            className="fixed inset-0 z-40 bg-background/60 backdrop-blur-sm"
            onClick={() => setSlideOverVm(null)}
          />
          <div className="fixed inset-y-0 right-0 z-50 w-96 border-l border-border bg-card p-6 shadow-xl overflow-y-auto">
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-base font-semibold text-foreground">{slideOverVm.name}</h2>
              <button
                onClick={() => setSlideOverVm(null)}
                className="rounded-md p-1 text-muted-foreground hover:bg-accent"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <VmPowerBadge state={slideOverVm.powerState} />
                <div className="flex items-center gap-2">
                  {slideOverVm.powerState !== 'poweredOn' && (
                    <button
                      onClick={() => { powerAction.mutate({ vmId: slideOverVm.id, action: 'on' }); setSlideOverVm(null); }}
                      className="flex items-center gap-1.5 rounded-lg bg-green-500/10 px-3 py-1.5 text-xs text-green-500 hover:bg-green-500/20"
                    >
                      <Play className="h-3.5 w-3.5" /> Power On
                    </button>
                  )}
                  {slideOverVm.powerState === 'poweredOn' && (
                    <button
                      onClick={() => { powerAction.mutate({ vmId: slideOverVm.id, action: 'off' }); setSlideOverVm(null); }}
                      className="flex items-center gap-1.5 rounded-lg bg-red-500/10 px-3 py-1.5 text-xs text-red-500 hover:bg-red-500/20"
                    >
                      <Square className="h-3.5 w-3.5" /> Power Off
                    </button>
                  )}
                </div>
              </div>

              {[
                { label: 'Guest OS', value: slideOverVm.guestOs || '—' },
                { label: 'Host', value: slideOverVm.hostName },
                { label: 'CPU', value: `${slideOverVm.cpuCount} vCPUs` },
                { label: 'Memory', value: `${Math.round(slideOverVm.memoryMb / 1024)} GB` },
                { label: 'IP Address', value: slideOverVm.ipAddress || '—' },
                { label: 'VMware Tools', value: slideOverVm.toolsStatus || '—' },
                {
                  label: 'Uptime',
                  value: slideOverVm.uptimeSeconds
                    ? formatDistanceToNow(new Date(Date.now() - slideOverVm.uptimeSeconds * 1000))
                    : '—',
                },
              ].map(({ label, value }) => (
                <div key={label} className="flex items-start justify-between rounded-lg bg-muted/40 px-3 py-2.5">
                  <span className="text-xs font-medium text-muted-foreground">{label}</span>
                  <span className="text-sm text-foreground">{value}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function VmPowerBadge({ state }: { state: VirtualMachine['powerState'] }) {
  const config = {
    poweredOn: { label: 'Running', class: 'text-green-500 bg-green-500/10' },
    poweredOff: { label: 'Off', class: 'text-slate-500 bg-slate-500/10' },
    suspended: { label: 'Suspended', class: 'text-yellow-500 bg-yellow-500/10' },
  }[state];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${config.class}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${
        state === 'poweredOn' ? 'bg-green-500 animate-pulse' : state === 'suspended' ? 'bg-yellow-500' : 'bg-slate-500'
      }`} />
      {config.label}
    </span>
  );
}

function UsageBar({ label, pct, detail }: { label: string; pct: number; detail: string }) {
  const color = pct > 90 ? '#ef4444' : pct > 70 ? '#eab308' : '#22c55e';
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="text-foreground">{detail}</span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-muted">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
      </div>
    </div>
  );
}
