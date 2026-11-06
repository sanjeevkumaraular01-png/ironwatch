'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from '@/lib/api';
import { useAgents, suggestAgent, isPrivateIpv4 } from '@/hooks/use-agents';
import { AxiosError } from 'axios';
import { EmptyState } from '@/components/ui/empty-state';
import { toast } from 'sonner';
import { formatDistanceToNow, format } from 'date-fns';
import {
  Search,
  Play,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Clock,
  Plus,
  Download,
  Loader2,
} from 'lucide-react';

interface DiscoveryJob {
  id: string;
  cidr: string;
  protocols: string[];
  status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  progress: number;
  totalHosts: number;
  foundHosts: number;
  startedAt?: string;
  completedAt?: string;
  createdAt: string;
  errorMessage?: string;
  viaAgent?: string;
  /** Started for a managed IP block (automatic or "Scan now") */
  auto?: boolean;
}

interface DiscoveredHost {
  id: string;
  ipAddress: string;
  hostname?: string;
  type?: string;
  model?: string;
  protocols: string[];
  isImported: boolean;
  assetId?: string;
}

const scanSchema = z.object({
  cidr: z.string().trim().min(1, 'Type the network to scan, e.g. 10.12.14.0/24').regex(/^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/, 'Write it as address/size, e.g. 10.12.14.0/24'),
  protocols: z.array(z.string()).min(1, 'Select at least one protocol'),
  agentId: z.string().optional(),
});

const serverReason = (err: unknown) => {
  const d = err instanceof AxiosError ? (err.response?.data as { message?: string | string[]; errors?: string[] } | undefined) : undefined;
  const m = d?.errors?.[0] ?? d?.message;
  return (Array.isArray(m) ? m[0] : m) ?? (err instanceof Error ? err.message : 'unknown error');
};
type ScanFormData = z.infer<typeof scanSchema>;

const PROTOCOLS = [
  { id: 'icmp', label: 'ICMP Ping' },
  { id: 'snmp', label: 'SNMP' },
  { id: 'redfish', label: 'Redfish' },
  { id: 'ipmi', label: 'IPMI/BMC' },
  { id: 'ssh', label: 'SSH' },
];

export default function DiscoveryPage() {
  const [selectedJob, setSelectedJob] = useState<string | null>(null);
  const [importingAll, setImportingAll] = useState(false);
  const removeImports = useMutation({
    mutationFn: (jobId: string) => apiPost<{ removed: number; kept: string[] }>(`/discovery/${jobId}/remove-imports`),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['discovery-results', selectedJob] });
      qc.invalidateQueries({ queryKey: ['assets'] });
      qc.invalidateQueries({ queryKey: ['asset-stats'] });
      toast.success(`Removed ${r.removed} server${r.removed === 1 ? '' : 's'} added by this scan${r.kept.length ? `; kept ${r.kept.length} that already have a login or hardware data (${r.kept.slice(0, 3).join(', ')})` : ''}`);
    },
    onError: (err) => toast.error(serverReason(err)),
  });
  const qc = useQueryClient();

  const { data: jobsData, isLoading: jobsLoading } = useQuery({
    queryKey: ['discovery-jobs'],
    queryFn: async () => {
      const res = await apiGet<{ items: Array<Record<string, unknown>> }>('/discovery');
      return {
        items: (res.items ?? []).map((j) => ({
          id: j.id,
          cidr: (j.cidrRange ?? j.cidr ?? '') as string,
          protocols: (Array.isArray(j.protocols) ? j.protocols : []) as string[],
          status: j.status as DiscoveryJob['status'],
          progress: ((j.options as { progress?: number } | undefined)?.progress ?? (j.status === 'COMPLETED' ? 100 : 0)) as number,
          totalHosts: (j.totalHosts ?? 0) as number,
          foundHosts: (j.discoveredHosts ?? j.foundHosts ?? 0) as number,
          startedAt: j.lastRunAt as string | undefined,
          completedAt: j.completedAt as string | undefined,
          createdAt: j.createdAt as string,
          errorMessage: (j.errorMessage ?? undefined) as string | undefined,
          viaAgent: (j.options as { agentId?: string } | undefined)?.agentId,
          auto: !!j.subnetId,
        })) as DiscoveryJob[],
      };
    },
    staleTime: 10_000,
    refetchInterval: 5_000,
  });

  const { data: resultsData } = useQuery({
    queryKey: ['discovery-results', selectedJob],
    queryFn: async () => {
      // All pages: a scan finds up to 1024 hosts, the API gives at most 100 per page
      const all: Array<Record<string, unknown>> = [];
      for (let page = 1; page <= 20; page++) {
        const res = await apiGet<{ items: Array<Record<string, unknown>>; totalPages?: number }>(`/discovery/${selectedJob}/results`, { page, limit: 100 });
        all.push(...(res.items ?? []));
        if (!res.totalPages || page >= res.totalPages) break;
      }
      return {
        items: all.map((r) => ({
          id: r.id as string,
          ipAddress: r.ipAddress as string,
          hostname: r.hostname as string | undefined,
          type: r.detectedType as string | undefined,
          model: [r.vendor, r.model].filter(Boolean).join(' ') || undefined,
          // Only what answered, not every protocol that was tried
          protocols: Array.isArray(r.protocols)
            ? r.protocols as string[]
            : Object.entries((r.protocols as Record<string, unknown>) ?? {}).filter(([, v]) => v === true).map(([k]) => k),
          isImported: !!r.importedAssetId,
          assetId: r.importedAssetId as string | undefined,
        })) as DiscoveredHost[],
      };
    },
    enabled: !!selectedJob,
    staleTime: 10_000,
  });

  const startScan = useMutation({
    mutationFn: async (data: ScanFormData) => {
      const job = await apiPost<{ id: string }>('/discovery', {
        name: `Scan ${data.cidr}`,
        cidrRange: data.cidr,
        protocols: data.protocols.map((p) => p.toUpperCase()),
        ...(data.agentId && { agentId: data.agentId }),
      });
      await apiPost(`/discovery/${job.id}/run`, {});
      return job;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['discovery-jobs'] });
      toast.success('Discovery scan started');
      form.reset({ cidr: '', protocols: ['icmp'], agentId: '' });
    },
    onError: (err) => toast.error(`Scan not started: ${serverReason(err)}`),
  });

  const importHost = useMutation({
    mutationFn: (hostId: string) => apiPost<{ alreadyExists?: boolean; hostname?: string }>(`/discovery/results/${hostId}/import`),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['discovery-results', selectedJob] });
      qc.invalidateQueries({ queryKey: ['assets'] });
      toast.success(res?.alreadyExists ? `Already in IronWatch as ${res.hostname ?? 'a server'}: linked, not added twice` : 'Server added. Add its BMC login under Credentials.');
    },
    onError: () => toast.error('Import failed'),
  });

  const form = useForm<ScanFormData>({
    resolver: zodResolver(scanSchema),
    defaultValues: { cidr: '', protocols: ['icmp'], agentId: '' },
  });
  const { data: agents } = useAgents();
  const cidrBase = (form.watch('cidr') ?? '').trim().split('/')[0];
  const agentId = form.watch('agentId');
  const privateNet = isPrivateIpv4(cidrBase);
  const suggested = suggestAgent(agents, cidrBase);

  const jobs = jobsData?.items ?? [];
  const results = resultsData?.items ?? [];

  const toggleProtocol = (proto: string) => {
    const current = form.getValues('protocols');
    if (current.includes(proto)) {
      form.setValue('protocols', current.filter((p) => p !== proto));
    } else {
      form.setValue('protocols', [...current, proto]);
    }
  };

  const statusIcon = (status: DiscoveryJob['status']) => {
    if (status === 'COMPLETED') return <CheckCircle2 className="h-4 w-4 text-green-500" />;
    if (status === 'FAILED') return <XCircle className="h-4 w-4 text-red-500" />;
    if (status === 'CANCELLED') return <XCircle className="h-4 w-4 text-muted-foreground" />;
    if (status === 'RUNNING') return <RefreshCw className="h-4 w-4 text-blue-500 animate-spin" />;
    return <Clock className="h-4 w-4 text-muted-foreground" />;
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Discovery</h1>
        <p className="text-sm text-muted-foreground">Scan networks to discover and import infrastructure assets</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* New scan form */}
        <div className="lg:col-span-1">
          <div className="rounded-xl border border-border bg-card p-5">
            <div className="mb-4 flex items-center gap-2">
              <Search className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-semibold text-foreground">New Scan</h2>
            </div>
            <form onSubmit={form.handleSubmit((data) => startScan.mutate(data))} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-foreground">CIDR Range</label>
                <input
                  {...form.register('cidr')}
                  placeholder="192.168.1.0/24"
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 font-mono text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                />
                {form.formState.errors.cidr && (
                  <p className="text-xs text-red-500">{form.formState.errors.cidr.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <label htmlFor="scan-through" className="text-sm font-medium text-foreground">Scan through</label>
                <select
                  id="scan-through"
                  {...form.register('agentId')}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none"
                >
                  <option value="">This IronWatch server (public addresses)</option>
                  {agents?.map((a) => (
                    <option key={a.id} value={a.id}>
                      DC agent: {a.name}{a.online ? '' : ' (offline)'}
                    </option>
                  ))}
                </select>
                {privateNet && !agentId && (
                  <p className="text-xs text-amber-600 dark:text-amber-400">
                    {cidrBase} is a private address: choose the DC agent in that network.
                    {suggested && (
                      <>
                        {' '}
                        <button type="button" onClick={() => form.setValue('agentId', suggested.id)} className="font-medium underline">
                          Use {suggested.name}
                        </button>
                      </>
                    )}
                  </p>
                )}
                {agentId && (
                  <p className="text-xs text-muted-foreground">
                    Through a DC agent IronWatch checks the BMC ports (443 web / Redfish, 5900 console) and recognises BMCs by their Redfish answer. Up to 1024 addresses per scan.
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium text-foreground">Discovery Protocols</label>
                {PROTOCOLS.map((proto) => {
                  const checked = form.watch('protocols').includes(proto.id);
                  return (
                    <label
                      key={proto.id}
                      className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-border px-3 py-2 hover:bg-accent transition-colors"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleProtocol(proto.id)}
                        className="h-4 w-4 rounded border-border accent-primary"
                      />
                      <span className="text-sm text-foreground">{proto.label}</span>
                    </label>
                  );
                })}
                {form.formState.errors.protocols && (
                  <p className="text-xs text-red-500">{form.formState.errors.protocols.message}</p>
                )}
              </div>

              <button
                type="submit"
                disabled={startScan.isPending}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
              >
                {startScan.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                Start Scan
              </button>
            </form>
          </div>
        </div>

        {/* Jobs list */}
        <div className="lg:col-span-2 space-y-5">
          <div className="rounded-xl border border-border bg-card p-5">
            <h2 className="mb-4 text-sm font-semibold text-foreground">Discovery Jobs</h2>
            {jobsLoading ? (
              <div className="flex h-32 items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-primary" />
              </div>
            ) : jobs.length === 0 ? (
              <EmptyState icon={Search} title="No scans yet" description="Start a discovery scan to find assets on your network." />
            ) : (
              <div className="space-y-2">
                {jobs.map((job) => (
                  <button
                    key={job.id}
                    onClick={() => setSelectedJob(job.id === selectedJob ? null : job.id)}
                    className={`w-full rounded-lg border p-4 text-left transition-colors ${
                      selectedJob === job.id
                        ? 'border-primary/50 bg-primary/5'
                        : 'border-border hover:bg-accent/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        {statusIcon(job.status)}
                        <span className="font-mono text-sm font-medium text-foreground">{job.cidr}</span>
                        {job.auto && <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary" title="Started for a managed IP block">auto</span>}
                        <div className="flex gap-1">
                          {job.protocols.map((p) => (
                            <span key={p} className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">
                              {p}
                            </span>
                          ))}
                        </div>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {formatDistanceToNow(new Date(job.createdAt), { addSuffix: true })}
                      </span>
                    </div>
                    {job.status === 'RUNNING' && (
                      <div className="mt-2">
                        <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
                          <span>Scanning... {job.foundHosts} found</span>
                          <span>{job.progress}%</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-muted">
                          <div
                            className="h-1.5 rounded-full bg-primary transition-all"
                            style={{ width: `${job.progress}%` }}
                          />
                        </div>
                      </div>
                    )}
                    {job.status === 'COMPLETED' && (
                      <p className="mt-1.5 text-xs text-green-600 dark:text-green-400">
                        Found {job.foundHosts} hosts of {job.totalHosts} scanned
                        {job.completedAt && ` — ${format(new Date(job.completedAt), 'HH:mm:ss')}`}
                      </p>
                    )}
                    {job.status === 'FAILED' && (
                      <p className="mt-1.5 text-xs text-red-500">Scan failed{job.errorMessage ? `: ${job.errorMessage}` : ''}</p>
                    )}
                    {job.status === 'CANCELLED' && (
                      <p className="mt-1.5 text-xs text-muted-foreground">Scan cancelled</p>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Results */}
          {selectedJob && (
            <div className="rounded-xl border border-border bg-card p-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground">
                  Scan Results ({results.length} hosts)
                </h2>
                {results.some((r) => r.isImported) && (
                  <button
                    onClick={() => {
                      const n = results.filter((r) => r.isImported).length;
                      if (confirm(`Remove the servers this scan added (${n})? Only servers without a BMC login or hardware data are removed; servers that were already in IronWatch stay.`)) removeImports.mutate(selectedJob);
                    }}
                    disabled={removeImports.isPending}
                    className="ml-auto mr-2 flex items-center gap-1.5 rounded-lg border border-red-500/40 px-3 py-1.5 text-sm text-red-600 hover:bg-red-500/10 disabled:opacity-50 dark:text-red-400"
                  >
                    {removeImports.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Remove imported servers
                  </button>
                )}
                <button
                  onClick={async () => {
                    // Only recognised BMCs, one after another (other hosts may be switches, PDUs or anything)
                    const todo = results.filter((r) => !r.isImported && r.type === 'BMC');
                    setImportingAll(true);
                    let done = 0;
                    try {
                      for (const h of todo) {
                        await apiPost(`/discovery/results/${h.id}/import`);
                        done++;
                      }
                      toast.success(`${done} server${done === 1 ? '' : 's'} imported. Add each one's BMC login under Credentials.`);
                    } catch (err) {
                      toast.error(`Imported ${done} of ${todo.length}, then: ${serverReason(err)}`);
                    } finally {
                      setImportingAll(false);
                      qc.invalidateQueries({ queryKey: ['discovery-results', selectedJob] });
                      qc.invalidateQueries({ queryKey: ['assets'] });
                    }
                  }}
                  disabled={importingAll || !results.some((r) => !r.isImported && r.type === 'BMC')}
                  className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-accent transition-colors disabled:opacity-50"
                >
                  {importingAll ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  Import all BMCs ({results.filter((r) => !r.isImported && r.type === 'BMC').length})
                </button>
              </div>
              {results.length === 0 ? (
                <div className="text-center text-sm text-muted-foreground py-8">No hosts discovered</div>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border">
                      <th className="pb-2 text-left font-medium text-muted-foreground">IP Address</th>
                      <th className="pb-2 text-left font-medium text-muted-foreground">Hostname / model</th>
                      <th className="pb-2 text-left font-medium text-muted-foreground">Protocols</th>
                      <th className="pb-2 text-right font-medium text-muted-foreground">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {results.map((host) => (
                      <tr key={host.id} className="hover:bg-accent/30">
                        <td className="py-2.5 font-mono text-foreground">{host.ipAddress}</td>
                        <td className="py-2.5 text-muted-foreground">
                          {host.hostname || host.model || '—'}
                          {host.type === 'BMC' && <span className="ml-1.5 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">BMC</span>}
                        </td>
                        <td className="py-2.5">
                          <div className="flex gap-1">
                            {host.protocols.map((p) => (
                              <span key={p} className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">
                                {p}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="py-2.5 text-right">
                          {host.isImported ? (
                            <span className="flex items-center justify-end gap-1 text-xs text-green-500">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Imported
                            </span>
                          ) : (
                            <button
                              onClick={() => importHost.mutate(host.id)}
                              disabled={importHost.isPending}
                              className="flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-xs text-foreground hover:bg-accent transition-colors ml-auto"
                            >
                              <Plus className="h-3 w-3" />
                              Import
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
