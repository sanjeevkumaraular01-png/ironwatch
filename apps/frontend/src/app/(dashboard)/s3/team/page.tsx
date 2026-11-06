'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowLeft, Loader2, Pencil, Users } from 'lucide-react';
import { apiGet, apiPut } from '@/lib/api';
import { errText, Field, inputCls, Modal } from '@/components/locations/locations-shared';
import { S3Bucket } from '@/components/s3/s3-shared';

interface Member {
  userId: string;
  role: string;
  email: string;
  name: string;
  active: boolean;
  everything: boolean;
  grants: Array<{ id: string; bucket: { id: string; name: string }; prefix: string; actions: string[]; expiresAt: string | null }>;
}
const ACTIONS = ['Read', 'Write', 'List'] as const;
type GrantRow = { bucketId: string; prefix: string; actions: string[] };
const ROLE: Record<string, string> = { OWNER: 'Owner', ADMIN: 'Administrator', MEMBER: 'Member', VIEWER: 'Viewer' };

export default function TeamPage() {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Member | null>(null);
  const { data: team, isLoading, isError } = useQuery({ queryKey: ['s3-team'], queryFn: () => apiGet<Member[]>('/s3/team') });
  const { data: buckets } = useQuery({ queryKey: ['s3-buckets'], queryFn: () => apiGet<S3Bucket[]>('/s3/buckets') });

  return (
    <div className="space-y-6">
      <Link href="/s3" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> S3 Workspace
      </Link>
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight"><Users className="h-6 w-6 text-primary" /> Team</h1>
        <p className="mt-1 text-sm text-muted-foreground">Who may open which bucket in the file manager. Owners and administrators have every bucket; a member or viewer sees only what is granted here, down to a folder: Read to download, Write to upload and delete, List to see the folder. Applications get access keys instead.</p>
      </div>

      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-5 py-3 font-medium">Person</th>
                <th className="px-3 py-3 font-medium">Role</th>
                <th className="px-3 py-3 font-medium">May open</th>
                <th className="w-12" />
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={4} className="px-5 py-6 text-muted-foreground"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading…</td></tr>
              ) : isError ? (
                <tr><td colSpan={4} className="px-5 py-6 text-muted-foreground">Only an administrator can see the team.</td></tr>
              ) : (
                (team ?? []).map((m) => (
                  <tr key={m.userId} className={`border-b border-border/60 last:border-0 ${m.active ? '' : 'opacity-50'}`}>
                    <td className="px-5 py-3">
                      <span className="font-medium">{m.name}</span>
                      <span className="block text-xs text-muted-foreground">{m.email}</span>
                    </td>
                    <td className="px-3 py-3 text-muted-foreground">{ROLE[m.role] ?? m.role}</td>
                    <td className="px-3 py-3 text-xs">
                      {m.everything ? (
                        <span className="text-muted-foreground">every bucket</span>
                      ) : !m.grants.length ? (
                        <span className="text-muted-foreground">nothing yet</span>
                      ) : (
                        m.grants.map((g) => (
                          <span key={g.id} className="block"><span className="font-mono">{g.bucket.name}{g.prefix ? `/${g.prefix}` : ''}</span> <span className="text-muted-foreground">· {g.actions.join(', ')}{g.expiresAt ? ` · until ${new Date(g.expiresAt).toLocaleDateString()}` : ''}</span></span>
                        ))
                      )}
                    </td>
                    <td className="pr-4 text-right">
                      {!m.everything && (
                        <button onClick={() => setEditing(m)} className="rounded p-1 text-muted-foreground hover:text-primary" aria-label={`Change access of ${m.name}`}><Pencil className="h-4 w-4" /></button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {editing && buckets && (
        <EditGrants
          member={editing}
          buckets={buckets}
          onClose={() => setEditing(null)}
          onDone={() => {
            qc.invalidateQueries({ queryKey: ['s3-team'] });
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

function EditGrants({ member, buckets, onClose, onDone }: { member: Member; buckets: S3Bucket[]; onClose: () => void; onDone: () => void }) {
  const active = buckets.filter((b) => b.state === 'ACTIVE');
  const [grants, setGrants] = useState<GrantRow[]>(member.grants.length ? member.grants.map((g) => ({ bucketId: g.bucket.id, prefix: g.prefix, actions: g.actions })) : [{ bucketId: active[0]?.id ?? '', prefix: '', actions: ['Read', 'List'] }]);
  const save = useMutation({
    mutationFn: (rows: GrantRow[]) => apiPut<{ grants: number }>(`/s3/team/${member.userId}/grants`, { grants: rows.filter((g) => g.bucketId && g.actions.length) }),
    onSuccess: (r) => {
      toast.success(r.grants ? `${member.name} may now open ${r.grants} bucket${r.grants === 1 ? '' : 's'} or folder${r.grants === 1 ? '' : 's'}` : `${member.name} has no S3 access now`);
      onDone();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const setGrant = (i: number, patch: Partial<GrantRow>) => setGrants((g) => g.map((row, k) => (k === i ? { ...row, ...patch } : row)));
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`Access of ${member.name}`}>
      <div className="space-y-3">
        {grants.map((g, i) => (
          <div key={i} className="grid grid-cols-[1fr_1fr_auto_auto] items-end gap-2 rounded-lg border border-border bg-muted/30 p-2">
            <Field id={`t-b-${i}`} label="Bucket">
              <select id={`t-b-${i}`} value={g.bucketId} onChange={(e) => setGrant(i, { bucketId: e.target.value })} className={inputCls}>
                {active.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </Field>
            <Field id={`t-p-${i}`} label="Folder (optional)">
              <input id={`t-p-${i}`} value={g.prefix} onChange={(e) => setGrant(i, { prefix: e.target.value })} className={`${inputCls} font-mono`} placeholder="reports/2026/" />
            </Field>
            <div className="flex flex-col gap-1 pb-1 text-xs">
              {ACTIONS.map((a) => (
                <label key={a} className="inline-flex items-center gap-1.5">
                  <input type="checkbox" checked={g.actions.includes(a)} onChange={(e) => setGrant(i, { actions: e.target.checked ? [...g.actions, a] : g.actions.filter((x) => x !== a) })} className="accent-primary" /> {a}
                </label>
              ))}
            </div>
            <button type="button" onClick={() => setGrants((rows) => rows.filter((_, k) => k !== i))} className="pb-1 text-xs text-muted-foreground hover:text-red-400">remove</button>
          </div>
        ))}
        <button type="button" onClick={() => setGrants((g) => [...g, { bucketId: active[0]?.id ?? '', prefix: '', actions: ['Read', 'List'] }])} className="text-xs text-primary hover:underline">+ another bucket or folder</button>
        <div className="flex justify-between gap-2 pt-2">
          <button type="button" onClick={() => confirm(`Take every S3 access away from ${member.name}?`) && save.mutate([])} className="rounded-lg border border-red-500/40 px-4 py-2 text-sm text-red-400 hover:bg-red-500/10">Remove all access</button>
          <span className="flex gap-2">
            <button type="button" onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button>
            <button type="button" onClick={() => save.mutate(grants)} disabled={save.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
              {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Save
            </button>
          </span>
        </div>
      </div>
    </Modal>
  );
}
