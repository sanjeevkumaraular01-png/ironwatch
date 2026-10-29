'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as Dialog from '@radix-ui/react-dialog';
import { apiGet, apiPost, apiDelete } from '@/lib/api';
import { EmptyState } from '@/components/ui/empty-state';
import { PageLoader } from '@/components/ui/loading-spinner';
import { toast } from 'sonner';
import { formatDistanceToNow } from 'date-fns';
import {
  Database,
  Layers,
  Box,
  ChevronRight,
  ChevronDown,
  Play,
  Square,
  RefreshCw,
  Plus,
  Trash2,
  X,
  Loader2,
} from 'lucide-react';

interface ProxmoxCluster {
  id: string;
  name: string;
  apiUrl?: string;
  lastSyncAt?: string | null;
  nodes: ProxmoxNode[];
}

interface ProxmoxNode {
  id: string;
  name: string;
  clusterId: string;
  status: 'online' | 'offline' | 'unknown';
  cpuUsage: number;
  cpuCount: number;
  memoryUsedBytes: number;
  memoryTotalBytes: number;
  diskUsedBytes: number;
  diskTotalBytes: number;
  uptime?: number;
  pveVersion?: string;
  vmCount: number;
  ctCount: number;
}

interface ProxmoxVM {
  id: string;
  vmid: number;
  name: string;
  nodeId: string;
  nodeName: string;
  type: 'qemu' | 'lxc';
  status: 'running' | 'stopped' | 'paused' | 'suspended' | string;
  cpus: number;
  maxmem: number;
  maxdisk: number;
  uptime?: number;
  cpu?: number;
  mem?: number;
  ip?: string;
  template?: boolean;
}

const addClusterSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  host: z.string().min(1, 'Host is required'),
  port: z.coerce.number().int().min(1).max(65535).default(8006),
  username: z.string().min(1, 'Username is required'),
  realm: z.string().min(1).default('pam'),
  password: z.string().min(1, 'Password is required'),
  verifySsl: z.boolean().default(false),
});
type AddClusterForm = z.infer<typeof addClusterSchema>;

export default function ProxmoxPage() {
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(new Set());
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const qc = useQueryClient();

  const { data: clustersData, isLoading } = useQuery({
    queryKey: ['proxmox-clusters'],
    queryFn: () => apiGet<{ items: ProxmoxCluster[] }>('/proxmox/clusters'),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  const { data: vmsData, isLoading: vmsLoading } = useQuery({
    queryKey: ['proxmox-vms', selectedNodeId],
    queryFn: () =>
      selectedNodeId
        ? apiGet<{ items: ProxmoxVM[] }>(`/proxmox/nodes/${selectedNodeId}/vms`, { limit: 200 })
        : Promise.resolve({ items: [] as ProxmoxVM[] }),
    staleTime: 15_000,
    refetchInterval: 30_000,
  });

  const powerAction = useMutation({
    mutationFn: ({ vmId, action }: { vmId: string; action: string }) =>
      apiPost(`/proxmox/vms/${vmId}/power`, { action }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['proxmox-vms'] });
      toast.success('Power action sent');
    },
    onError: (err: unknown) => {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error(msg || 'Power action failed');
    },
  });

  const syncCluster = useMutation({
    mutationFn: (clusterId: string) =>
      apiPost<{ nodes: number; vms: number }>(`/proxmox/clusters/${clusterId}/sync`, {}),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['proxmox-clusters'] });
      qc.invalidateQueries({ queryKey: ['proxmox-vms'] });
      toast.success(`Synced ${res.nodes} nodes, ${res.vms} guests`);
    },
    onError: (err: unknown) => {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error(msg || 'Sync failed');
    },
  });

  const deleteCluster = useMutation({
    mutationFn: (clusterId: string) => apiDelete(`/proxmox/clusters/${clusterId}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['proxmox-clusters'] });
      qc.invalidateQueries({ queryKey: ['assets'] });
      setSelectedNodeId(null);
      toast.success('Cluster removed');
    },
    onError: () => toast.error('Failed to remove cluster'),
  });

  const form = useForm<z.input<typeof addClusterSchema>, unknown, AddClusterForm>({
    resolver: zodResolver(addClusterSchema),
    defaultValues: { port: 8006, realm: 'pam', verifySsl: false },
  });

  const addCluster = useMutation({
    mutationFn: (data: AddClusterForm) => apiPost<{ id: string; syncError?: string }>('/proxmox/clusters', data),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['proxmox-clusters'] });
      qc.invalidateQueries({ queryKey: ['assets'] });
      setAddOpen(false);
      form.reset({ port: 8006, realm: 'pam', verifySsl: false });
      if (res.syncError) toast.warning(`Cluster saved, but the first sync failed: ${res.syncError}`);
      else toast.success('Cluster added and synced');
    },
    onError: (err: unknown) => {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error(msg || 'Failed to add cluster');
    },
  });

  const clusters = clustersData?.items ?? [];
  const vms = vmsData?.items ?? [];

  const toggleNode = (nodeId: string) => {
    setExpandedNodes((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  };

  const fmtBytes = (b: number) => {
    if (b > 1e12) return `${(b / 1e12).toFixed(1)} TB`;
    if (b > 1e9) return `${(b / 1e9).toFixed(1)} GB`;
    if (b > 1e6) return `${(b / 1e6).toFixed(0)} MB`;
    return `${b} B`;
  };

  if (isLoading) return <PageLoader />;

  const addButton = (
    <button
      onClick={() => setAddOpen(true)}
      className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
    >
      <Plus className="h-4 w-4" />
      Add Cluster
    </button>
  );

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Proxmox</h1>
          <p className="text-sm text-muted-foreground">Manage Proxmox VE clusters, nodes, VMs and containers</p>
        </div>
        {addButton}
      </div>

      {clusters.length === 0 ? (
        <EmptyState
          icon={Database}
          title="No Proxmox clusters"
          description="Add a Proxmox VE cluster with its API credentials to manage nodes and guests here."
          action={addButton}
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-5">
          {/* Tree sidebar */}
          <div className="lg:col-span-2">
            <div className="rounded-xl border border-border bg-card p-4">
              <h2 className="mb-3 text-sm font-semibold text-foreground">Clusters & Nodes</h2>
              <div className="space-y-1">
                {clusters.map((cluster) => (
                  <div key={cluster.id}>
                    <div className="flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-medium text-foreground">
                      <Database className="h-4 w-4 text-green-500" />
                      <span className="truncate">{cluster.name}</span>
                      <span className="ml-auto flex items-center gap-1">
                        <span className="text-xs text-muted-foreground" title={cluster.lastSyncAt ? `Synced ${formatDistanceToNow(new Date(cluster.lastSyncAt), { addSuffix: true })}` : 'Never synced'}>
                          {cluster.nodes.length} nodes
                        </span>
                        <button
                          onClick={() => syncCluster.mutate(cluster.id)}
                          disabled={syncCluster.isPending}
                          className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
                          title="Sync cluster"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${syncCluster.isPending ? 'animate-spin' : ''}`} />
                        </button>
                        <button
                          onClick={() => { if (confirm(`Remove cluster "${cluster.name}" and its node assets?`)) deleteCluster.mutate(cluster.id); }}
                          className="rounded-md p-1 text-muted-foreground hover:bg-red-500/10 hover:text-red-500"
                          title="Remove cluster"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    </div>
                    {cluster.nodes.map((node) => (
                      <div key={node.id}>
                        <button
                          onClick={() => {
                            toggleNode(node.id);
                            setSelectedNodeId(node.id === selectedNodeId ? null : node.id);
                          }}
                          className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors ${
                            selectedNodeId === node.id ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                          }`}
                        >
                          {expandedNodes.has(node.id) ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                          <div className={`h-2 w-2 rounded-full ${node.status === 'online' ? 'bg-green-500' : node.status === 'offline' ? 'bg-red-500' : 'bg-slate-400'}`} />
                          <span className="font-medium">{node.name}</span>
                          <span className="ml-auto text-xs">{node.vmCount + node.ctCount}</span>
                        </button>
                        {expandedNodes.has(node.id) && (
                          <div className="ml-6 mt-1 space-y-1 rounded-lg border border-border bg-muted/20 p-3">
                            <NodeResourceBars node={node} fmtBytes={fmtBytes} />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* VMs & Containers */}
          <div className="lg:col-span-3">
            <div className="rounded-xl border border-border bg-card p-5">
              <h2 className="mb-4 text-sm font-semibold text-foreground">
                VMs & Containers
                {selectedNodeId && (
                  <span className="ml-2 text-xs text-muted-foreground">
                    — {clusters.flatMap((c) => c.nodes).find((n) => n.id === selectedNodeId)?.name}
                  </span>
                )}
              </h2>
              {!selectedNodeId ? (
                <EmptyState icon={Layers} title="Select a node" description="Choose a node on the left to see its VMs and containers." />
              ) : vmsLoading ? (
                <PageLoader />
              ) : vms.length === 0 ? (
                <EmptyState icon={Layers} title="No VMs or containers" description="No workloads found on the selected node. Try syncing the cluster." />
              ) : (
                <div className="space-y-2">
                  {vms.map((vm) => (
                    <div key={vm.id} className="flex items-center justify-between gap-3 rounded-xl border border-border p-3 hover:bg-accent/30 transition-colors">
                      <div className="flex items-center gap-3">
                        <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${vm.type === 'qemu' ? 'bg-blue-500/10' : 'bg-teal-500/10'}`}>
                          {vm.type === 'qemu' ? (
                            <Layers className="h-4 w-4 text-blue-500" />
                          ) : (
                            <Box className="h-4 w-4 text-teal-500" />
                          )}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-foreground">{vm.name}</span>
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground uppercase">
                              {vm.type === 'qemu' ? 'VM' : 'CT'} {vm.vmid}
                            </span>
                            {vm.template && (
                              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">template</span>
                            )}
                            <VmStatusBadge status={vm.status} />
                          </div>
                          <div className="flex items-center gap-3 text-xs text-muted-foreground">
                            <span>{vm.cpus} vCPU</span>
                            <span>{fmtBytes(vm.maxmem)}</span>
                            {vm.ip && <span>{vm.ip}</span>}
                            <span>{vm.nodeName}</span>
                          </div>
                        </div>
                      </div>

                      {!vm.template && (
                        <div className="flex items-center gap-1">
                          {vm.status !== 'running' ? (
                            <button
                              onClick={() => powerAction.mutate({ vmId: vm.id, action: 'start' })}
                              disabled={powerAction.isPending}
                              className="rounded-md p-1.5 text-green-500 hover:bg-green-500/10 transition-colors"
                              title="Start"
                            >
                              <Play className="h-3.5 w-3.5" />
                            </button>
                          ) : (
                            <>
                              <button
                                onClick={() => powerAction.mutate({ vmId: vm.id, action: 'shutdown' })}
                                disabled={powerAction.isPending}
                                className="rounded-md p-1.5 text-red-500 hover:bg-red-500/10 transition-colors"
                                title="Shutdown"
                              >
                                <Square className="h-3.5 w-3.5" />
                              </button>
                              <button
                                onClick={() => powerAction.mutate({ vmId: vm.id, action: 'reboot' })}
                                disabled={powerAction.isPending}
                                className="rounded-md p-1.5 text-blue-500 hover:bg-blue-500/10 transition-colors"
                                title="Reboot"
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Add cluster dialog */}
      <Dialog.Root open={addOpen} onOpenChange={setAddOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-background/60 backdrop-blur-sm" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-card p-6 shadow-xl">
            <div className="mb-5 flex items-center justify-between">
              <Dialog.Title className="text-base font-semibold text-foreground">Add Proxmox Cluster</Dialog.Title>
              <Dialog.Close className="rounded-md p-1 text-muted-foreground hover:bg-accent">
                <X className="h-4 w-4" />
              </Dialog.Close>
            </div>
            <form onSubmit={form.handleSubmit((d) => addCluster.mutate(d))} className="space-y-4">
              <Field label="Cluster name" error={form.formState.errors.name?.message}>
                <input {...form.register('name')} placeholder="Lab cluster" className={inputCls} />
              </Field>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <Field label="Host / IP" error={form.formState.errors.host?.message}>
                    <input {...form.register('host')} placeholder="pve.lab.local" className={inputCls} />
                  </Field>
                </div>
                <Field label="Port" error={form.formState.errors.port?.message}>
                  <input {...form.register('port')} type="number" className={inputCls} />
                </Field>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <Field label="Username" error={form.formState.errors.username?.message}>
                    <input {...form.register('username')} placeholder="root" className={inputCls} />
                  </Field>
                </div>
                <Field label="Realm" error={form.formState.errors.realm?.message}>
                  <input {...form.register('realm')} placeholder="pam" className={inputCls} />
                </Field>
              </div>
              <Field label="Password / API token secret" error={form.formState.errors.password?.message}>
                <input {...form.register('password')} type="password" className={inputCls} autoComplete="new-password" />
              </Field>
              <label className="flex items-center gap-2 text-sm text-foreground">
                <input type="checkbox" {...form.register('verifySsl')} className="h-4 w-4 rounded border-border accent-primary" />
                Verify TLS certificate
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <Dialog.Close className="rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-accent">
                  Cancel
                </Dialog.Close>
                <button
                  type="submit"
                  disabled={addCluster.isPending}
                  className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
                >
                  {addCluster.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                  Add & Sync
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

const inputCls = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';

function Field({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="text-sm font-medium text-foreground">{label}</label>
      {children}
      {error && <p className="text-xs text-red-500">{error}</p>}
    </div>
  );
}

function VmStatusBadge({ status }: { status: string }) {
  const config: Record<string, string> = {
    running: 'text-green-500 bg-green-500/10',
    stopped: 'text-slate-500 bg-slate-500/10',
    paused: 'text-yellow-500 bg-yellow-500/10',
    suspended: 'text-blue-500 bg-blue-500/10',
  };
  return (
    <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium uppercase ${config[status] ?? 'text-muted-foreground bg-muted'}`}>
      {status}
    </span>
  );
}

function NodeResourceBars({
  node,
  fmtBytes,
}: {
  node: ProxmoxNode;
  fmtBytes: (b: number) => string;
}) {
  const cpuPct = Math.round(node.cpuUsage * 100);
  const memPct = node.memoryTotalBytes > 0 ? Math.round((node.memoryUsedBytes / node.memoryTotalBytes) * 100) : 0;
  const diskPct = node.diskTotalBytes > 0 ? Math.round((node.diskUsedBytes / node.diskTotalBytes) * 100) : 0;

  return (
    <div className="space-y-2">
      {node.pveVersion && <p className="text-xs text-muted-foreground">PVE {node.pveVersion} · {node.cpuCount} cores</p>}
      {[
        { label: 'CPU', pct: cpuPct, detail: `${cpuPct}%` },
        { label: 'Memory', pct: memPct, detail: `${fmtBytes(node.memoryUsedBytes)} / ${fmtBytes(node.memoryTotalBytes)}` },
        { label: 'Disk', pct: diskPct, detail: `${fmtBytes(node.diskUsedBytes)} / ${fmtBytes(node.diskTotalBytes)}` },
      ].map(({ label, pct, detail }) => (
        <div key={label} className="space-y-0.5">
          <div className="flex justify-between text-xs">
            <span className="text-muted-foreground">{label}</span>
            <span className="text-foreground">{detail}</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-muted">
            <div
              className="h-full rounded-full"
              style={{ width: `${pct}%`, background: pct > 90 ? '#ef4444' : pct > 70 ? '#eab308' : '#22c55e' }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
