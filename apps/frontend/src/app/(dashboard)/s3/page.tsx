'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowRight, BarChart3, Database, DatabaseBackup, HardDrive, KeyRound, Link2, Loader2, Plus, RefreshCw, Server, Trash2, Users } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '@/lib/api';
import { errText, Field, inputCls, Modal, UsageBar, useIsAdmin } from '@/components/locations/locations-shared';
import { ago, fmtBytes, S3Bucket, S3Node, StateBadge } from '@/components/s3/s3-shared';
import { InstallNode } from '@/components/s3/install-node';

interface Overview {
  nodes: number;
  buckets: number;
  keys: number;
  objectBytes: number;
  objects: number;
  capacityBytes: number;
  usedBytes: number;
}

export default function S3Page() {
  const qc = useQueryClient();
  const admin = useIsAdmin();
  const [creating, setCreating] = useState(false);
  const [addingNode, setAddingNode] = useState(false);
  const [installing, setInstalling] = useState(false);
  const { data: ov } = useQuery({ queryKey: ['s3-overview'], queryFn: () => apiGet<Overview>('/s3/overview'), refetchInterval: 60_000, enabled: admin });
  const { data: nodes, isLoading: nodesLoading, isError } = useQuery({ queryKey: ['s3-nodes'], queryFn: () => apiGet<S3Node[]>('/s3/nodes'), refetchInterval: (q) => ((q.state.data as S3Node[] | undefined)?.some((n) => n.installState === 'INSTALLING') ? 3_000 : 60_000), enabled: admin });
  const { data: buckets, isLoading: bucketsLoading } = useQuery({ queryKey: ['s3-buckets'], queryFn: () => apiGet<S3Bucket[]>('/s3/buckets'), refetchInterval: 60_000 });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['s3-overview'] });
    qc.invalidateQueries({ queryKey: ['s3-nodes'] });
    qc.invalidateQueries({ queryKey: ['s3-buckets'] });
  };
  const refreshNode = useMutation({
    mutationFn: (id: string) => apiPost(`/s3/nodes/${id}/refresh`),
    onSuccess: () => {
      toast.success('Node read');
      refresh();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const removeBucket = useMutation({
    mutationFn: ({ id, force }: { id: string; force: boolean }) => apiDelete<{ deletedObjects: number }>(`/s3/buckets/${id}${force ? '?force=true' : ''}`),
    onSuccess: (r) => {
      toast.success(r.deletedObjects ? `Bucket and ${r.deletedObjects} objects deleted` : 'Bucket deleted');
      refresh();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const removeNode = useMutation({
    mutationFn: (id: string) => apiDelete(`/s3/nodes/${id}`),
    onSuccess: () => {
      toast.success('Node removed');
      refresh();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const pct = ov && ov.capacityBytes ? Math.round((ov.usedBytes / ov.capacityBytes) * 100) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <HardDrive className="h-6 w-6 text-primary" /> S3 Workspace
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{admin ? 'Object storage on your own nodes: buckets pinned to a disk, files, and scoped access keys that work with every S3 client.' : 'The buckets and folders you were given. Open one to see its files.'}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/s3/shares" className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm hover:bg-muted">
            <Link2 className="h-4 w-4" /> Share links
          </Link>
          {admin && (
            <>
              <Link href="/s3/backups" className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm hover:bg-muted">
                <DatabaseBackup className="h-4 w-4" /> Backups
              </Link>
              <Link href="/s3/usage" className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm hover:bg-muted">
                <BarChart3 className="h-4 w-4" /> Usage
              </Link>
              <Link href="/s3/team" className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm hover:bg-muted">
                <Users className="h-4 w-4" /> Team
              </Link>
              <Link href="/s3/keys" className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm hover:bg-muted">
                <KeyRound className="h-4 w-4" /> Access keys
              </Link>
              <button onClick={() => setInstalling(true)} className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm hover:bg-muted">
                <Server className="h-4 w-4" /> Install on a VPS
              </button>
              <button onClick={() => setAddingNode(true)} className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm hover:bg-muted">
                <Plus className="h-4 w-4" /> Add existing node
              </button>
              <button onClick={() => setCreating(true)} disabled={!nodes?.length} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50">
                <Plus className="h-4 w-4" /> Create bucket
              </button>
            </>
          )}
        </div>
      </div>

      {admin && (
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Tile label="Storage used" value={ov ? fmtBytes(ov.usedBytes) : '—'} sub={ov && ov.capacityBytes ? `of ${fmtBytes(ov.capacityBytes)} · ${pct}%` : 'no disks read yet'} bar={pct} />
        <Tile label="Buckets" value={ov ? String(ov.buckets) : '—'} sub={ov ? `${ov.objects.toLocaleString()} objects · ${fmtBytes(ov.objectBytes)}` : ''} />
        <Tile label="Access keys" value={ov ? String(ov.keys) : '—'} sub="active, scoped per bucket and prefix" />
        <Tile label="Storage nodes" value={ov ? String(ov.nodes) : '—'} sub={nodes ? `${nodes.filter((n) => n.state === 'ONLINE').length} online` : ''} />
      </div>
      )}

      {admin && (
      <section className="rounded-2xl border border-border bg-card">
        <h2 className="flex items-center gap-2 border-b border-border px-5 py-3 text-sm font-semibold">
          <Server className="h-4 w-4 text-primary" /> Storage nodes and disks
        </h2>
        {nodesLoading ? (
          <p className="flex items-center gap-2 p-5 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
        ) : isError ? (
          <p className="p-5 text-sm text-muted-foreground">S3 Workspace needs access to all servers; ask an administrator.</p>
        ) : !nodes?.length ? (
          <p className="p-5 text-sm text-muted-foreground">No storage node yet. Add one that already runs SeaweedFS (see docs/S3-WORKSPACE.md for the lab setup).</p>
        ) : (
          <ul className="divide-y divide-border/60">
            {nodes.map((n) => (
              <li key={n.id} className="px-5 py-4">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-semibold">{n.name}</span>
                  <StateBadge state={n.state} />
                  <span className="font-mono text-xs text-muted-foreground">{n.endpoint}</span>
                  <span className="text-xs text-muted-foreground">{n.engine} {n.engineVersion ?? ''} · {n.buckets} bucket{n.buckets === 1 ? '' : 's'} · {n.keys} key{n.keys === 1 ? '' : 's'} · read {ago(n.lastSeenAt)}</span>
                  {n.probeState && <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${n.probeState === 'OK' ? 'bg-emerald-500/15 text-emerald-400' : 'bg-red-500/15 text-red-400'}`} title={n.probeError ?? 'S3 check with the admin key'}>S3 check {n.probeState === 'OK' ? 'passes' : 'fails'}</span>}
                  {admin && (
                    <span className="ml-auto flex gap-1">
                      <button onClick={() => refreshNode.mutate(n.id)} className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`Read ${n.name} now`} title="Read now">
                        <RefreshCw className={`h-4 w-4 ${refreshNode.isPending ? 'animate-spin' : ''}`} />
                      </button>
                      <button onClick={() => confirm(`Remove node ${n.name} from IronWatch? The engine and its data stay as they are.`) && removeNode.mutate(n.id)} className="rounded p-1.5 text-muted-foreground hover:bg-red-500/10 hover:text-red-400" aria-label={`Remove ${n.name}`}>
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </span>
                  )}
                </div>
                {n.lastError && n.installState !== 'INSTALLING' && <p className="mt-1 text-xs text-red-400">{n.lastError}</p>}
                {n.installState && (
                  <div className={`mt-2 rounded-lg border px-3 py-2 text-xs ${n.installState === 'FAILED' ? 'border-red-500/40 bg-red-500/5' : n.installState === 'INSTALLING' ? 'border-sky-500/40 bg-sky-500/5' : 'border-border bg-muted/30'}`}>
                    <p className="font-medium">
                      {n.installState === 'INSTALLING' ? 'Installing through the DC agent…' : n.installState === 'READY' ? 'Installed through the DC agent' : 'Install failed'}
                      {n.dataDirs?.length ? <span className="font-normal text-muted-foreground"> · data in {n.dataDirs.map((d) => `${d.path} (${d.diskType})`).join(', ')}</span> : null}
                    </p>
                    {(n.installState === 'INSTALLING' || n.installState === 'FAILED') && (
                      <ul className="mt-1 space-y-0.5 font-mono text-[11px] text-muted-foreground">
                        {(n.installLog ?? []).slice(-8).map((l, i) => (
                          <li key={i} className={l.level === 'error' ? 'text-red-400' : ''}>{new Date(l.at).toLocaleTimeString()} {l.step}: {l.message}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                  {n.targets.length === 0 && <p className="text-xs text-muted-foreground">No disks read yet; the master address may be missing.</p>}
                  {n.targets.map((t) => {
                    const p = t.capacityBytes && t.usedBytes !== null ? Math.round((t.usedBytes / t.capacityBytes) * 100) : null;
                    return (
                      <div key={t.id} className="rounded-xl border border-border bg-background p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-2 text-sm font-medium"><Database className="h-4 w-4 text-muted-foreground" /> {t.name}</span>
                          <StateBadge state={t.state} />
                        </div>
                        <p className="mt-1 font-mono text-[11px] text-muted-foreground">{t.path ?? '—'} · {t.diskType}</p>
                        <p className="mt-2 text-xs tabular-nums">{fmtBytes(t.usedBytes)} / {fmtBytes(t.capacityBytes)}{p !== null ? ` · ${p}%` : ''}</p>
                        <UsageBar percent={p} className="mt-1" />
                      </div>
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      )}

      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <h2 className="border-b border-border px-5 py-3 text-sm font-semibold">Buckets</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-5 py-3 font-medium">Name</th>
                <th className="px-3 py-3 font-medium">Node · disk</th>
                <th className="px-3 py-3 text-right font-medium">Size</th>
                <th className="px-3 py-3 text-right font-medium">Objects</th>
                <th className="px-3 py-3 font-medium">Created</th>
                <th className="px-3 py-3 font-medium">State</th>
                <th className="w-24" />
              </tr>
            </thead>
            <tbody>
              {bucketsLoading ? (
                <tr><td colSpan={7} className="px-5 py-6 text-muted-foreground"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading…</td></tr>
              ) : !buckets?.length ? (
                <tr><td colSpan={7} className="px-5 py-8 text-center text-muted-foreground">{admin ? 'No buckets yet.' : 'You have not been given any bucket yet; ask an administrator.'}</td></tr>
              ) : (
                buckets.map((b) => (
                  <tr key={b.id} className="group border-b border-border/60 last:border-0 hover:bg-muted/30">
                    <td className="px-5 py-3">
                      <Link href={`/s3/buckets/${b.id}`} className="font-mono font-medium text-foreground hover:text-primary">{b.name}</Link>
                      {b.lastError && <span className="block text-xs text-red-400">{b.lastError}</span>}
                    </td>
                    <td className="px-3 py-3 text-muted-foreground">{admin ? `${b.node.name}${b.target ? ` · ${b.target.name}` : ''}` : b.myActions.join(', ')}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{fmtBytes(b.sizeBytes)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{b.objectCount.toLocaleString()}</td>
                    <td className="px-3 py-3 text-muted-foreground">{new Date(b.createdAt).toLocaleDateString()}</td>
                    <td className="px-3 py-3"><StateBadge state={b.state} /></td>
                    <td className="pr-4 text-right">
                      <span className="inline-flex items-center gap-1">
                        {admin && (
                          <button
                            onClick={() => {
                              if (b.objectCount > 0) {
                                if (confirm(`Delete bucket ${b.name} WITH its ${b.objectCount.toLocaleString()} objects (${fmtBytes(b.sizeBytes)})? This cannot be undone.`)) removeBucket.mutate({ id: b.id, force: true });
                              } else if (confirm(`Delete empty bucket ${b.name}?`)) removeBucket.mutate({ id: b.id, force: false });
                            }}
                            className="rounded p-1 text-muted-foreground hover:text-red-400"
                            aria-label={`Delete ${b.name}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                        <Link href={`/s3/buckets/${b.id}`} aria-label={`Open ${b.name}`}>
                          <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                        </Link>
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {creating && nodes && <CreateBucket nodes={nodes} onClose={() => setCreating(false)} onDone={refresh} />}
      {addingNode && <AddNode onClose={() => setAddingNode(false)} onDone={refresh} />}
      {installing && <InstallNode onClose={() => setInstalling(false)} onStarted={refresh} />}
    </div>
  );
}

function Tile({ label, value, sub, bar }: { label: string; value: string; sub: string; bar?: number | null }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>
      {bar !== undefined && bar !== null && <UsageBar percent={bar} className="mt-2" />}
    </div>
  );
}

function CreateBucket({ nodes, onClose, onDone }: { nodes: S3Node[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ nodeId: nodes[0]?.id ?? '', name: '', targetId: nodes[0]?.targets[0]?.id ?? '' });
  const node = nodes.find((n) => n.id === f.nodeId);
  const create = useMutation({
    mutationFn: () => apiPost<{ id: string; name: string }>('/s3/buckets', { nodeId: f.nodeId, name: f.name.trim().toLowerCase(), targetId: f.targetId || null }),
    onSuccess: (r) => {
      toast.success(`Bucket ${r.name} created`);
      onDone();
      onClose();
    },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Create bucket">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (f.name.trim()) create.mutate();
        }}
      >
        <Field id="b-name" label="Bucket name" hint="3–63 lowercase letters, digits and hyphens; this is the name S3 clients use">
          <input id="b-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} className={`${inputCls} font-mono`} placeholder="company-docs" autoFocus />
        </Field>
        <Field id="b-node" label="Storage node">
          <select id="b-node" value={f.nodeId} onChange={(e) => setF({ ...f, nodeId: e.target.value, targetId: nodes.find((n) => n.id === e.target.value)?.targets[0]?.id ?? '' })} className={inputCls}>
            {nodes.map((n) => (
              <option key={n.id} value={n.id}>{n.name} · {n.endpoint}</option>
            ))}
          </select>
        </Field>
        <Field id="b-target" label="Disk" hint="The bucket's data stays on this disk; adding another disk later does not move it">
          <select id="b-target" value={f.targetId} onChange={(e) => setF({ ...f, targetId: e.target.value })} className={inputCls}>
            <option value="">Engine default</option>
            {(node?.targets ?? []).map((t) => (
              <option key={t.id} value={t.id}>{t.name} · {fmtBytes(t.capacityBytes && t.usedBytes !== null ? t.capacityBytes - t.usedBytes : null)} free</option>
            ))}
          </select>
        </Field>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button>
          <button type="submit" disabled={!f.name.trim() || create.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
            {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Create bucket
          </button>
        </div>
      </form>
    </Modal>
  );
}

function AddNode({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: '', endpoint: '', s3Url: '', filerUrl: '', masterUrl: '', iamUrl: '', adminAccessKey: '', adminSecretKey: '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const add = useMutation({
    mutationFn: () => apiPost<{ id: string; bucketsFound: number }>('/s3/nodes', { ...f, masterUrl: f.masterUrl || null, iamUrl: f.iamUrl || null }),
    onSuccess: (r) => {
      toast.success(`Node added; ${r.bucketsFound} bucket${r.bucketsFound === 1 ? '' : 's'} found on it`);
      onDone();
      onClose();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const ready = f.name && f.endpoint && f.s3Url && f.filerUrl && f.adminAccessKey && f.adminSecretKey;
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Add storage node">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) add.mutate();
        }}
      >
        <p className="text-xs text-muted-foreground">A SeaweedFS engine that already runs (version 4.50 or newer, started with -s3 -filer -iam). IronWatch tries the addresses and the admin key before saving; the secret is stored encrypted.</p>
        <div className="grid grid-cols-2 gap-3">
          <Field id="n-name" label="Name"><input id="n-name" value={f.name} onChange={set('name')} className={inputCls} placeholder="Lab VPS" /></Field>
          <Field id="n-endpoint" label="Endpoint for S3 clients"><input id="n-endpoint" value={f.endpoint} onChange={set('endpoint')} className={`${inputCls} font-mono`} placeholder="https://s3.example.com" /></Field>
          <Field id="n-s3" label="S3 API (from IronWatch)"><input id="n-s3" value={f.s3Url} onChange={set('s3Url')} className={`${inputCls} font-mono`} placeholder="http://s3-lab:8333" /></Field>
          <Field id="n-filer" label="Filer"><input id="n-filer" value={f.filerUrl} onChange={set('filerUrl')} className={`${inputCls} font-mono`} placeholder="http://s3-lab:8888" /></Field>
          <Field id="n-master" label="Master (disks and usage)"><input id="n-master" value={f.masterUrl} onChange={set('masterUrl')} className={`${inputCls} font-mono`} placeholder="http://s3-lab:9333" /></Field>
          <Field id="n-iam" label="IAM API (access keys)"><input id="n-iam" value={f.iamUrl} onChange={set('iamUrl')} className={`${inputCls} font-mono`} placeholder="http://s3-lab:8111" /></Field>
          <Field id="n-ak" label="Admin access key"><input id="n-ak" value={f.adminAccessKey} onChange={set('adminAccessKey')} className={`${inputCls} font-mono`} autoComplete="off" /></Field>
          <Field id="n-sk" label="Admin secret key"><input id="n-sk" type="password" value={f.adminSecretKey} onChange={set('adminSecretKey')} className={`${inputCls} font-mono`} autoComplete="new-password" /></Field>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button>
          <button type="submit" disabled={!ready || add.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
            {add.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Add node
          </button>
        </div>
      </form>
    </Modal>
  );
}
