'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowLeft, Copy, KeyRound, Loader2, Plus, Trash2 } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '@/lib/api';
import { errText, Field, inputCls, Modal, useIsAdmin } from '@/components/locations/locations-shared';
import { ago, S3Bucket, S3Key, S3Node } from '@/components/s3/s3-shared';

const ACTIONS = ['Read', 'Write', 'List', 'Tagging'] as const;
type GrantRow = { bucketId: string; prefix: string; actions: string[] };

export default function KeysPage() {
  const qc = useQueryClient();
  const admin = useIsAdmin();
  const [creating, setCreating] = useState(false);
  const [made, setMade] = useState<{ name: string; accessKey: string; secretKey: string; endpoint: string } | null>(null);
  const { data: keys, isLoading } = useQuery({ queryKey: ['s3-keys'], queryFn: () => apiGet<S3Key[]>('/s3/keys') });
  const { data: nodes } = useQuery({ queryKey: ['s3-nodes'], queryFn: () => apiGet<S3Node[]>('/s3/nodes') });
  const { data: buckets } = useQuery({ queryKey: ['s3-buckets'], queryFn: () => apiGet<S3Bucket[]>('/s3/buckets') });
  const revoke = useMutation({
    mutationFn: (id: string) => apiDelete(`/s3/keys/${id}`),
    onSuccess: () => {
      toast.success('Key revoked; it stops working on the engine within seconds');
      qc.invalidateQueries({ queryKey: ['s3-keys'] });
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
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight"><KeyRound className="h-6 w-6 text-primary" /> Access keys</h1>
          <p className="mt-1 text-sm text-muted-foreground">One key per application or person, limited to buckets and prefixes. The secret is shown once; a revoked key is refused by the engine within seconds.</p>
        </div>
        {admin && (
          <button onClick={() => setCreating(true)} disabled={!buckets?.length} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50">
            <Plus className="h-4 w-4" /> New key
          </button>
        )}
      </div>

      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-5 py-3 font-medium">Name</th>
                <th className="px-3 py-3 font-medium">Access key</th>
                <th className="px-3 py-3 font-medium">May</th>
                <th className="px-3 py-3 font-medium">Node</th>
                <th className="px-3 py-3 font-medium">Made</th>
                <th className="w-12" />
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={6} className="px-5 py-6 text-muted-foreground"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading…</td></tr>
              ) : !keys?.length ? (
                <tr><td colSpan={6} className="px-5 py-8 text-center text-muted-foreground">No keys yet.</td></tr>
              ) : (
                keys.map((k) => (
                  <tr key={k.id} className={`border-b border-border/60 last:border-0 ${k.revokedAt ? 'opacity-50' : ''}`}>
                    <td className="px-5 py-3 font-medium">{k.name}{k.revokedAt && <span className="ml-2 rounded-md bg-red-500/15 px-1.5 py-0.5 text-[11px] text-red-400">Revoked</span>}{k.expiresAt && !k.revokedAt && <span className="block text-xs text-muted-foreground">expires {new Date(k.expiresAt).toLocaleDateString()}</span>}</td>
                    <td className="px-3 py-3 font-mono text-xs">{k.accessKey}</td>
                    <td className="px-3 py-3 text-xs">
                      {k.grants.map((g) => (
                        <span key={g.id} className="block"><span className="font-mono">{g.bucket.name}{g.prefix ? `/${g.prefix}` : ''}</span> <span className="text-muted-foreground">· {g.actions.join(', ')}</span></span>
                      ))}
                    </td>
                    <td className="px-3 py-3 text-muted-foreground">{k.node.name}</td>
                    <td className="px-3 py-3 text-muted-foreground">{ago(k.createdAt)}</td>
                    <td className="pr-4 text-right">
                      {admin && !k.revokedAt && (
                        <button onClick={() => confirm(`Revoke key ${k.name}? Every application using it loses access now.`) && revoke.mutate(k.id)} className="rounded p-1 text-muted-foreground hover:text-red-400" aria-label={`Revoke ${k.name}`}><Trash2 className="h-4 w-4" /></button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {creating && nodes && buckets && (
        <NewKey
          nodes={nodes}
          buckets={buckets}
          onClose={() => setCreating(false)}
          onDone={(r) => {
            qc.invalidateQueries({ queryKey: ['s3-keys'] });
            setMade(r);
          }}
        />
      )}
      {made && (
        <Modal open onOpenChange={(o) => !o && setMade(null)} title={`Key "${made.name}" is ready`}>
          <p className="text-sm text-muted-foreground">Copy the secret now: it is not shown again. Any S3 client works with these three values.</p>
          <div className="mt-3 space-y-2 text-sm">
            {[['Endpoint', made.endpoint], ['Access key', made.accessKey], ['Secret key', made.secretKey]].map(([label, value]) => (
              <div key={label} className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2">
                <span className="w-24 text-xs text-muted-foreground">{label}</span>
                <code className="flex-1 break-all font-mono text-xs">{value}</code>
                <button onClick={() => navigator.clipboard.writeText(value).then(() => toast.success(`${label} copied`))} className="rounded p-1 text-muted-foreground hover:text-foreground" aria-label={`Copy ${label}`}><Copy className="h-4 w-4" /></button>
              </div>
            ))}
          </div>
          <div className="mt-4 flex justify-end">
            <button onClick={() => setMade(null)} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">Done</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function NewKey({ nodes, buckets, onClose, onDone }: { nodes: S3Node[]; buckets: S3Bucket[]; onClose: () => void; onDone: (r: { name: string; accessKey: string; secretKey: string; endpoint: string }) => void }) {
  const withIam = nodes.filter((n) => buckets.some((b) => b.node.id === n.id));
  const [nodeId, setNodeId] = useState(withIam[0]?.id ?? '');
  const [name, setName] = useState('');
  const [expires, setExpires] = useState('');
  const nodeBuckets = buckets.filter((b) => b.node.id === nodeId && b.state === 'ACTIVE');
  const [grants, setGrants] = useState<GrantRow[]>([{ bucketId: nodeBuckets[0]?.id ?? '', prefix: '', actions: ['Read', 'List'] }]);
  const create = useMutation({
    mutationFn: () => apiPost<{ name: string; accessKey: string; secretKey: string; endpoint: string }>('/s3/keys', { nodeId, name, grants: grants.filter((g) => g.bucketId), expiresAt: expires ? new Date(expires).toISOString() : null }),
    onSuccess: (r) => {
      onDone(r);
      onClose();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const setGrant = (i: number, patch: Partial<GrantRow>) => setGrants((g) => g.map((row, k) => (k === i ? { ...row, ...patch } : row)));
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="New access key">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && grants.some((g) => g.bucketId && g.actions.length)) create.mutate();
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field id="k-name" label="Name" hint="Who or what uses it"><input id="k-name" value={name} onChange={(e) => setName(e.target.value)} className={inputCls} placeholder="Backup script" autoFocus /></Field>
          <Field id="k-node" label="Storage node">
            <select id="k-node" value={nodeId} onChange={(e) => { setNodeId(e.target.value); setGrants([{ bucketId: buckets.find((b) => b.node.id === e.target.value)?.id ?? '', prefix: '', actions: ['Read', 'List'] }]); }} className={inputCls}>
              {withIam.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
            </select>
          </Field>
        </div>
        <div className="space-y-2">
          <p className="text-sm font-medium">May access</p>
          {grants.map((g, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2 rounded-lg border border-border bg-muted/30 p-2">
              <Field id={`g-b-${i}`} label="Bucket">
                <select id={`g-b-${i}`} value={g.bucketId} onChange={(e) => setGrant(i, { bucketId: e.target.value })} className={inputCls}>
                  {nodeBuckets.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </Field>
              <Field id={`g-p-${i}`} label="Prefix (optional)">
                <input id={`g-p-${i}`} value={g.prefix} onChange={(e) => setGrant(i, { prefix: e.target.value })} className={`${inputCls} font-mono`} placeholder="reports/2026/" />
              </Field>
              <div className="flex flex-col gap-1 pb-1 text-xs">
                {ACTIONS.map((a) => (
                  <label key={a} className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={g.actions.includes(a)} onChange={(e) => setGrant(i, { actions: e.target.checked ? [...g.actions, a] : g.actions.filter((x) => x !== a) })} className="accent-primary" /> {a}
                  </label>
                ))}
              </div>
            </div>
          ))}
          <button type="button" onClick={() => setGrants((g) => [...g, { bucketId: nodeBuckets[0]?.id ?? '', prefix: '', actions: ['Read', 'List'] }])} className="text-xs text-primary hover:underline">+ another bucket or prefix</button>
        </div>
        <Field id="k-exp" label="Expires (optional)"><input id="k-exp" type="date" value={expires} onChange={(e) => setExpires(e.target.value)} className={inputCls} /></Field>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button>
          <button type="submit" disabled={!name.trim() || create.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
            {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Create key
          </button>
        </div>
      </form>
    </Modal>
  );
}
