'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowLeft, DatabaseBackup, History, Loader2, Play, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import { errText, Field, inputCls, Modal } from '@/components/locations/locations-shared';
import { ago, fmtBytes, S3Bucket } from '@/components/s3/s3-shared';

interface Run {
  id: string;
  kind: 'BACKUP' | 'RESTORE';
  status: 'RUNNING' | 'OK' | 'FAILED';
  startedAt: string;
  finishedAt: string | null;
  scanned: number;
  copied: number;
  skipped: number;
  bytes: number;
  error: string | null;
}
interface Backup {
  id: string;
  name: string;
  destEndpoint: string;
  destBucket: string;
  destPrefix: string;
  everyHours: number;
  enabled: boolean;
  lastRunAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  lastObjects: number | null;
  lastBytes: number | null;
  bucket: { id: string; name: string; node: { name: string } };
  lastRun: Run | null;
}

export default function BackupsPage() {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [history, setHistory] = useState<Backup | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['s3-backups'], queryFn: () => apiGet<Backup[]>('/s3/backups'), refetchInterval: 15_000 });
  const { data: buckets } = useQuery({ queryKey: ['s3-buckets'], queryFn: () => apiGet<S3Bucket[]>('/s3/buckets') });
  const refresh = () => qc.invalidateQueries({ queryKey: ['s3-backups'] });
  const run = useMutation({
    mutationFn: (id: string) => apiPost(`/s3/backups/${id}/run`),
    onSuccess: () => {
      toast.success('Backup started');
      refresh();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const restore = useMutation({
    mutationFn: (id: string) => apiPost(`/s3/backups/${id}/restore`, {}),
    onSuccess: () => {
      toast.success('Restore started: what the bucket lacks is copied back');
      refresh();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const toggle = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => apiPatch(`/s3/backups/${id}`, { enabled }),
    onSuccess: refresh,
    onError: (e) => toast.error(errText(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiDelete(`/s3/backups/${id}`),
    onSuccess: () => {
      toast.success('Backup removed from IronWatch; the copies at the destination stay');
      refresh();
    },
    onError: (e) => toast.error(errText(e)),
  });

  return (
    <div className="space-y-6">
      <Link href="/s3" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> S3 Workspace
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight"><DatabaseBackup className="h-6 w-6 text-primary" /> Backups</h1>
          <p className="mt-1 text-sm text-muted-foreground">A single node is not highly available: every bucket that matters needs a copy somewhere else. A backup copies new and changed objects to any S3-compatible destination (another node, Backblaze B2, Wasabi, AWS S3) on a schedule and never deletes there; Restore copies back what the bucket lacks.</p>
        </div>
        <button onClick={() => setAdding(true)} disabled={!buckets?.length} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50">
          <Plus className="h-4 w-4" /> New backup
        </button>
      </div>

      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-5 py-3 font-medium">Backup</th>
                <th className="px-3 py-3 font-medium">Destination</th>
                <th className="px-3 py-3 font-medium">Every</th>
                <th className="px-3 py-3 font-medium">Last run</th>
                <th className="w-40" />
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={5} className="px-5 py-6 text-muted-foreground"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading…</td></tr>
              ) : !data?.length ? (
                <tr><td colSpan={5} className="px-5 py-8 text-center text-muted-foreground">No backups yet. Every bucket on a single node should have one.</td></tr>
              ) : (
                data.map((b) => (
                  <tr key={b.id} className={`border-b border-border/60 last:border-0 ${b.enabled ? '' : 'opacity-60'}`}>
                    <td className="px-5 py-3">
                      <span className="font-medium">{b.name}</span>
                      <span className="block font-mono text-xs text-muted-foreground">{b.bucket.name} · {b.bucket.node.name}</span>
                    </td>
                    <td className="px-3 py-3 font-mono text-xs text-muted-foreground">{b.destEndpoint.replace(/^https?:\/\//, '')}/{b.destBucket}{b.destPrefix ? `/${b.destPrefix}` : ''}</td>
                    <td className="px-3 py-3">
                      <label className="inline-flex items-center gap-2 text-xs">
                        <input type="checkbox" checked={b.enabled} onChange={(e) => toggle.mutate({ id: b.id, enabled: e.target.checked })} className="accent-primary" /> {b.everyHours} h
                      </label>
                    </td>
                    <td className="px-3 py-3 text-xs">
                      {!b.lastStatus ? (
                        <span className="text-muted-foreground">never</span>
                      ) : (
                        <>
                          <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${b.lastStatus === 'OK' ? 'bg-emerald-500/15 text-emerald-400' : b.lastStatus === 'RUNNING' ? 'bg-sky-500/15 text-sky-300' : 'bg-red-500/15 text-red-400'}`}>{b.lastStatus === 'OK' ? 'OK' : b.lastStatus === 'RUNNING' ? 'Running' : 'Failed'}</span>
                          <span className="ml-2 text-muted-foreground">{ago(b.lastRunAt)}{b.lastRun ? ` · ${b.lastRun.copied} copied, ${b.lastRun.skipped} unchanged, ${fmtBytes(b.lastRun.bytes)}` : ''}</span>
                          {b.lastError && <span className="block text-red-400">{b.lastError}</span>}
                        </>
                      )}
                    </td>
                    <td className="pr-4 text-right">
                      <span className="inline-flex gap-1">
                        <button onClick={() => run.mutate(b.id)} className="rounded p-1 text-muted-foreground hover:text-primary" aria-label="Run now" title="Run now"><Play className="h-4 w-4" /></button>
                        <button onClick={() => confirm(`Restore ${b.bucket.name} from ${b.destBucket}? Objects the bucket lacks (or holds in another size) are copied back; nothing is deleted.`) && restore.mutate(b.id)} className="rounded p-1 text-muted-foreground hover:text-primary" aria-label="Restore" title="Restore"><RotateCcw className="h-4 w-4" /></button>
                        <button onClick={() => setHistory(b)} className="rounded p-1 text-muted-foreground hover:text-primary" aria-label="History" title="History"><History className="h-4 w-4" /></button>
                        <button onClick={() => confirm(`Remove backup "${b.name}" from IronWatch? The copies at the destination stay.`) && remove.mutate(b.id)} className="rounded p-1 text-muted-foreground hover:text-red-400" aria-label="Remove"><Trash2 className="h-4 w-4" /></button>
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {adding && buckets && <NewBackup buckets={buckets} onClose={() => setAdding(false)} onDone={refresh} />}
      {history && <RunHistory backup={history} onClose={() => setHistory(null)} />}
    </div>
  );
}

function NewBackup({ buckets, onClose, onDone }: { buckets: S3Bucket[]; onClose: () => void; onDone: () => void }) {
  const active = buckets.filter((b) => b.state === 'ACTIVE');
  const [f, setF] = useState({ bucketId: active[0]?.id ?? '', name: '', destEndpoint: '', destRegion: 'us-east-1', destBucket: '', destPrefix: '', destAccessKey: '', destSecretKey: '', destPathStyle: true, everyHours: '24' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const create = useMutation({
    mutationFn: () => apiPost<{ id: string }>('/s3/backups', { ...f, everyHours: Number(f.everyHours), destPrefix: f.destPrefix || null, destRegion: f.destRegion || null }),
    onSuccess: () => {
      toast.success('Backup added; the first run starts within 10 minutes');
      onDone();
      onClose();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const ready = f.bucketId && f.name && f.destEndpoint && f.destBucket && f.destAccessKey && f.destSecretKey;
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="New backup">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) create.mutate();
        }}
      >
        <p className="text-xs text-muted-foreground">The destination must be outside the node. Examples: Backblaze B2 <code className="font-mono">https://s3.eu-central-003.backblazeb2.com</code>, Wasabi <code className="font-mono">https://s3.eu-central-1.wasabisys.com</code>, AWS <code className="font-mono">https://s3.eu-central-1.amazonaws.com</code>, or another IronWatch storage node. The key is tried before saving and stored encrypted.</p>
        <div className="grid grid-cols-2 gap-3">
          <Field id="bk-bucket" label="Bucket to back up">
            <select id="bk-bucket" value={f.bucketId} onChange={set('bucketId')} className={inputCls}>
              {active.map((b) => <option key={b.id} value={b.id}>{b.name} · {b.node.name}</option>)}
            </select>
          </Field>
          <Field id="bk-name" label="Name"><input id="bk-name" value={f.name} onChange={set('name')} className={inputCls} placeholder="docs to Backblaze" /></Field>
          <Field id="bk-ep" label="Destination endpoint"><input id="bk-ep" value={f.destEndpoint} onChange={set('destEndpoint')} className={`${inputCls} font-mono`} placeholder="https://s3.eu-central-003.backblazeb2.com" /></Field>
          <Field id="bk-region" label="Region"><input id="bk-region" value={f.destRegion} onChange={set('destRegion')} className={`${inputCls} font-mono`} placeholder="us-east-1" /></Field>
          <Field id="bk-db" label="Destination bucket"><input id="bk-db" value={f.destBucket} onChange={set('destBucket')} className={`${inputCls} font-mono`} placeholder="webyne-backups" /></Field>
          <Field id="bk-prefix" label="Prefix (optional)"><input id="bk-prefix" value={f.destPrefix} onChange={set('destPrefix')} className={`${inputCls} font-mono`} placeholder="docs/" /></Field>
          <Field id="bk-ak" label="Access key"><input id="bk-ak" value={f.destAccessKey} onChange={set('destAccessKey')} className={`${inputCls} font-mono`} autoComplete="off" /></Field>
          <Field id="bk-sk" label="Secret key"><input id="bk-sk" type="password" value={f.destSecretKey} onChange={set('destSecretKey')} className={`${inputCls} font-mono`} autoComplete="new-password" /></Field>
          <Field id="bk-every" label="Every">
            <select id="bk-every" value={f.everyHours} onChange={set('everyHours')} className={inputCls}>
              <option value="1">hour</option>
              <option value="6">6 hours</option>
              <option value="24">day</option>
              <option value="168">week</option>
            </select>
          </Field>
          <label className="flex items-center gap-2 pt-6 text-sm">
            <input type="checkbox" checked={f.destPathStyle} onChange={(e) => setF({ ...f, destPathStyle: e.target.checked })} className="accent-primary" /> Path-style addressing
            <span className="text-xs text-muted-foreground">(on for most; off for AWS virtual-hosted)</span>
          </label>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button>
          <button type="submit" disabled={!ready || create.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
            {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Add backup
          </button>
        </div>
      </form>
    </Modal>
  );
}

function RunHistory({ backup, onClose }: { backup: Backup; onClose: () => void }) {
  const { data, isLoading } = useQuery({ queryKey: ['s3-backup-runs', backup.id], queryFn: () => apiGet<Run[]>(`/s3/backups/${backup.id}/runs`), refetchInterval: 10_000 });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`Runs of ${backup.name}`}>
      {isLoading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
      ) : !data?.length ? (
        <p className="text-sm text-muted-foreground">No runs yet.</p>
      ) : (
        <ul className="max-h-96 divide-y divide-border/60 overflow-y-auto text-sm">
          {data.map((r) => (
            <li key={r.id} className="py-2">
              <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${r.status === 'OK' ? 'bg-emerald-500/15 text-emerald-400' : r.status === 'RUNNING' ? 'bg-sky-500/15 text-sky-300' : 'bg-red-500/15 text-red-400'}`}>{r.kind === 'BACKUP' ? 'Backup' : 'Restore'} · {r.status}</span>
              <span className="ml-2 text-xs text-muted-foreground">{new Date(r.startedAt).toLocaleString()} · {r.copied} copied, {r.skipped} unchanged of {r.scanned} · {fmtBytes(r.bytes)}</span>
              {r.error && <span className="block text-xs text-red-400">{r.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
