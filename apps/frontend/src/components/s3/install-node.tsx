'use client';

import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, Loader2, Server } from 'lucide-react';
import { apiGet, apiPost } from '@/lib/api';
import { errText, Field, inputCls, Modal } from '@/components/locations/locations-shared';
import { fmtBytes } from '@/components/s3/s3-shared';

interface AgentRow {
  id: string;
  name: string;
  online: boolean;
  version: string | null;
  hostname: string | null;
}
interface Mount {
  path: string;
  device: string;
  fstype: string;
  rota: boolean | null;
  totalBytes: number;
  freeBytes: number;
  writable: boolean;
}
interface PreflightAnswer {
  agent: { id: string; name: string; hostname: string | null; remoteIp: string | null; version: string | null };
  preflight: { os: { name: string | null }; cpus: number; memMB: number; supervisor: string; clockSynced: boolean | null; ports: Record<string, boolean>; mounts: Mount[]; installed: { version: string; running: boolean } | null };
  blockers: string[];
  warnings: string[];
  release: { version: string };
}

const tagFor = (m: Mount) => (/nvme/.test(m.device) ? 'nvme' : m.rota === false ? 'ssd' : m.rota === true ? 'hdd' : /nfs|cifs|smb/.test(m.fstype) ? 'nfs' : 'disk');

/** Install the S3 engine on the machine behind a DC agent (STORAGE_NODE=1): pick the agent, check it, choose disks, go. */
export function InstallNode({ onClose, onStarted }: { onClose: () => void; onStarted: (nodeId: string) => void }) {
  const { data: agents } = useQuery({ queryKey: ['agents'], queryFn: () => apiGet<AgentRow[]>('/agents') });
  const [agentId, setAgentId] = useState('');
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<Record<string, string>>({}); // path -> tag
  const [pf, setPf] = useState<PreflightAnswer | null>(null);
  const preflight = useMutation({
    mutationFn: () => apiPost<PreflightAnswer>('/s3/install/preflight', { agentId }),
    onSuccess: (r) => {
      setPf(r);
      if (!name) setName(`${r.agent.name} storage`);
      const first = r.preflight.mounts.filter((m) => m.writable && m.freeBytes >= 2 * 1024 ** 3).sort((a, b) => b.freeBytes - a.freeBytes)[0];
      setChosen(first ? { [first.path]: tagFor(first) } : {});
    },
    onError: (e) => toast.error(errText(e)),
  });
  const install = useMutation({
    mutationFn: () => apiPost<{ nodeId: string }>('/s3/install', { agentId, name, dataDirs: Object.entries(chosen).map(([path, diskType]) => ({ path, diskType })) }),
    onSuccess: (r) => {
      toast.success('Install started; the node shows every step');
      onStarted(r.nodeId);
      onClose();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const online = (agents ?? []).filter((a) => a.online);
  const tags = Object.values(chosen);
  const dupTag = tags.some((t, i) => tags.indexOf(t) !== i);

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Install a storage node">
      <div className="space-y-4">
        <p className="text-xs text-muted-foreground">
          The DC agent on the machine must run as a storage node (<code className="font-mono">STORAGE_NODE=1</code>, agent 1.4 or newer). IronWatch asks it what the machine has, then the agent downloads SeaweedFS {pf?.release.version ?? '4.50'} from its GitHub release, checks the sha256, writes the identity IronWatch generated and starts the engine on 127.0.0.1. Data goes into <code className="font-mono">ironwatch-seaweed/</code> inside the directories you choose; nothing is formatted or mounted.
        </p>
        <div className="grid grid-cols-[1fr_auto] items-end gap-2">
          <Field id="in-agent" label="DC agent (online)">
            <select id="in-agent" value={agentId} onChange={(e) => { setAgentId(e.target.value); setPf(null); }} className={inputCls}>
              <option value="">Choose…</option>
              {online.map((a) => <option key={a.id} value={a.id}>{a.name}{a.hostname ? ` · ${a.hostname}` : ''}{a.version ? ` · ${a.version}` : ''}</option>)}
            </select>
          </Field>
          <button type="button" onClick={() => preflight.mutate()} disabled={!agentId || preflight.isPending} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted disabled:opacity-50">
            {preflight.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Server className="h-4 w-4" />} Check machine
          </button>
        </div>

        {pf && (
          <>
            <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs">
              <p><span className="font-medium">{pf.agent.hostname ?? pf.agent.name}</span> · {pf.preflight.os.name ?? 'Linux'} · {pf.preflight.cpus} CPUs · {Math.round(pf.preflight.memMB / 1024)} GB RAM · {pf.preflight.supervisor === 'systemd' ? 'systemd (root)' : 'engine runs as a child of the agent'} · clock {pf.preflight.clockSynced === null ? 'unknown' : pf.preflight.clockSynced ? 'synced' : 'NOT synced'}</p>
              {pf.preflight.installed && <p className="mt-1">Already installed: SeaweedFS {pf.preflight.installed.version}, {pf.preflight.installed.running ? 'running' : 'stopped'}. Installing again keeps the data and rewrites the config with a new admin key.</p>}
              {pf.blockers.map((b) => <p key={b} className="mt-1 flex items-center gap-1 text-red-400"><AlertTriangle className="h-3.5 w-3.5" /> {b}</p>)}
              {pf.warnings.map((w) => <p key={w} className="mt-1 flex items-center gap-1 text-amber-400"><AlertTriangle className="h-3.5 w-3.5" /> {w}</p>)}
              {!pf.blockers.length && !pf.warnings.length && <p className="mt-1 flex items-center gap-1 text-emerald-400"><CheckCircle2 className="h-3.5 w-3.5" /> Ready for the engine</p>}
            </div>
            <div>
              <p className="mb-1 text-sm font-medium">Disks (mounted filesystems): choose where data lives, each with its own tag</p>
              <ul className="divide-y divide-border/60 rounded-lg border border-border">
                {pf.preflight.mounts.map((m) => {
                  const ok = m.writable && m.freeBytes >= 2 * 1024 ** 3;
                  const on = m.path in chosen;
                  return (
                    <li key={m.path} className={`flex flex-wrap items-center gap-3 px-3 py-2 text-sm ${ok ? '' : 'opacity-50'}`}>
                      <input type="checkbox" checked={on} disabled={!ok} onChange={(e) => setChosen((c) => { const n = { ...c }; if (e.target.checked) n[m.path] = tagFor(m); else delete n[m.path]; return n; })} className="accent-primary" aria-label={`Use ${m.path}`} />
                      <span className="w-48 font-mono text-xs">{m.path}</span>
                      <span className="text-xs text-muted-foreground">{m.device} · {m.fstype} · {fmtBytes(m.freeBytes)} free of {fmtBytes(m.totalBytes)}{m.rota === true ? ' · spinning' : m.rota === false ? ' · solid state' : ''}{m.writable ? '' : ' · not writable'}</span>
                      {on && <input value={chosen[m.path]} onChange={(e) => setChosen((c) => ({ ...c, [m.path]: e.target.value.toLowerCase() }))} className={`${inputCls} ml-auto w-24 font-mono`} aria-label={`Tag of ${m.path}`} />}
                    </li>
                  );
                })}
              </ul>
              {dupTag && <p className="mt-1 text-xs text-red-400">Every directory needs its own tag: a bucket is pinned to a tag.</p>}
            </div>
            <Field id="in-name" label="Node name"><input id="in-name" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} /></Field>
          </>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button>
          <button type="button" onClick={() => install.mutate()} disabled={!pf || pf.blockers.length > 0 || !Object.keys(chosen).length || dupTag || !name.trim() || install.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
            {install.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Install engine
          </button>
        </div>
      </div>
    </Modal>
  );
}
