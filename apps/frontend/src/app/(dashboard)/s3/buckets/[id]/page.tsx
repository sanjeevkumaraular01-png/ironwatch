'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowLeft, Copy, Download, File, Folder, FolderPlus, Link2, Loader2, Trash2, Upload } from 'lucide-react';
import { api, apiGet, apiPost } from '@/lib/api';
import { errText, Field, inputCls, Modal } from '@/components/locations/locations-shared';
import { fmtBytes } from '@/components/s3/s3-shared';

interface Listing {
  bucket: { id: string; name: string; node: string };
  prefix: string;
  folders: string[];
  files: Array<{ key: string; size: number; lastModified: string | null; etag: string | null }>;
  nextToken: string | null;
  /** What the signed-in person may do right here */
  can: { read: boolean; write: boolean };
  actions: string[];
}

const base = (key: string) => key.replace(/\/$/, '').split('/').pop() ?? key;

export default function BucketPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const [prefix, setPrefix] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [newFolder, setNewFolder] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const [sharing, setSharing] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const { data, isLoading, isError } = useQuery({ queryKey: ['s3-objects', id, prefix], queryFn: () => apiGet<Listing>(`/s3/buckets/${id}/objects`, { prefix: prefix || undefined }) });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['s3-objects', id] });
    qc.invalidateQueries({ queryKey: ['s3-buckets'] });
    setSelected(new Set());
  };
  const remove = useMutation({
    mutationFn: (keys: string[]) => apiPost<{ deleted: number }>(`/s3/buckets/${id}/objects/delete`, { keys }),
    onSuccess: (r) => {
      toast.success(`${r.deleted} object${r.deleted === 1 ? '' : 's'} deleted`);
      refresh();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const mkdir = useMutation({
    mutationFn: (name: string) => apiPost(`/s3/buckets/${id}/folders`, { prefix: `${prefix}${name}` }),
    onSuccess: () => {
      toast.success('Folder created');
      setNewFolder(false);
      refresh();
    },
    onError: (e) => toast.error(errText(e)),
  });

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    for (const file of Array.from(files)) {
      setUploading(file.name);
      try {
        const form = new FormData();
        form.append('file', file);
        await api.post(`/s3/buckets/${id}/objects`, form, { params: { prefix: prefix || undefined }, timeout: 0 });
        toast.success(`${file.name} uploaded`);
      } catch (e) {
        toast.error(`${file.name}: ${errText(e)}`);
      }
    }
    setUploading(null);
    refresh();
    if (fileInput.current) fileInput.current.value = '';
  };

  const download = async (key: string) => {
    try {
      const res = await api.get(`/s3/buckets/${id}/download`, { params: { key }, responseType: 'blob', timeout: 0 });
      const url = URL.createObjectURL(res.data as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = base(key);
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const crumbs = prefix.split('/').filter(Boolean);
  const toggle = (k: string) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    return n;
  });

  if (isLoading) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>;
  if (isError || !data) return <p className="text-sm text-muted-foreground">This bucket could not be read.</p>;

  return (
    <div className="space-y-4">
      <Link href="/s3" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> S3 Workspace
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav className="flex flex-wrap items-center gap-1 text-sm">
          <button onClick={() => setPrefix('')} className="font-mono font-semibold hover:text-primary">{data.bucket.name}</button>
          {crumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-1">
              <span className="text-muted-foreground">/</span>
              <button onClick={() => setPrefix(crumbs.slice(0, i + 1).join('/') + '/')} className="hover:text-primary">{c}</button>
            </span>
          ))}
        </nav>
        <div className="flex flex-wrap gap-2">
          {!data.can.write && <span className="self-center text-xs text-muted-foreground">{data.can.read ? 'Read only here' : 'Open a folder you were given'}</span>}
          {data.can.write && selected.size > 0 && (
            <button onClick={() => confirm(`Delete ${selected.size} item${selected.size === 1 ? '' : 's'}? Folders are deleted with everything in them.`) && remove.mutate([...selected])} className="inline-flex items-center gap-2 rounded-lg border border-red-500/40 px-3 py-2 text-sm text-red-400 hover:bg-red-500/10">
              <Trash2 className="h-4 w-4" /> Delete {selected.size}
            </button>
          )}
          {data.can.write && (
            <>
              <button onClick={() => setNewFolder(true)} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted">
                <FolderPlus className="h-4 w-4" /> New folder
              </button>
              <input ref={fileInput} type="file" multiple className="hidden" onChange={(e) => upload(e.target.files)} />
              <button onClick={() => fileInput.current?.click()} disabled={!!uploading} className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
                {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} {uploading ? `Uploading ${uploading}…` : 'Upload'}
              </button>
            </>
          )}
        </div>
      </div>

      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
              <th className="w-8 px-3 py-2" />
              <th className="px-3 py-2 font-medium">Name</th>
              <th className="px-3 py-2 text-right font-medium">Size</th>
              <th className="px-3 py-2 font-medium">Modified</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {!data.folders.length && !data.files.length && (
              <tr><td colSpan={5} className="px-5 py-10 text-center text-muted-foreground">Empty. Upload a file or create a folder.</td></tr>
            )}
            {data.folders.map((f) => (
              <tr key={f} className="border-b border-border/60 last:border-0 hover:bg-muted/30">
                <td className="px-3 py-2">{data.can.write && <input type="checkbox" checked={selected.has(f)} onChange={() => toggle(f)} className="accent-primary" aria-label={`Select ${base(f)}`} />}</td>
                <td className="px-3 py-2">
                  <button onClick={() => setPrefix(f)} className="inline-flex items-center gap-2 font-medium hover:text-primary"><Folder className="h-4 w-4 text-amber-400" /> {base(f)}</button>
                </td>
                <td className="px-3 py-2 text-right text-muted-foreground">—</td>
                <td className="px-3 py-2 text-muted-foreground">—</td>
                <td />
              </tr>
            ))}
            {data.files.map((o) => (
              <tr key={o.key} className="border-b border-border/60 last:border-0 hover:bg-muted/30">
                <td className="px-3 py-2">{data.can.write && <input type="checkbox" checked={selected.has(o.key)} onChange={() => toggle(o.key)} className="accent-primary" aria-label={`Select ${base(o.key)}`} />}</td>
                <td className="px-3 py-2"><span className="inline-flex items-center gap-2"><File className="h-4 w-4 text-muted-foreground" /> {base(o.key)}</span></td>
                <td className="px-3 py-2 text-right tabular-nums">{fmtBytes(o.size)}</td>
                <td className="px-3 py-2 text-muted-foreground">{o.lastModified ? new Date(o.lastModified).toLocaleString() : '—'}</td>
                <td className="px-2 py-2">
                  {data.can.read && (
                    <span className="inline-flex gap-0.5">
                      <button onClick={() => setSharing(o.key)} className="rounded p-1 text-muted-foreground hover:text-primary" aria-label={`Share ${base(o.key)}`} title="Share link"><Link2 className="h-4 w-4" /></button>
                      <button onClick={() => download(o.key)} className="rounded p-1 text-muted-foreground hover:text-primary" aria-label={`Download ${base(o.key)}`}><Download className="h-4 w-4" /></button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {data.nextToken && <p className="px-5 py-3 text-xs text-muted-foreground">More than 200 entries here; open a folder or use an S3 client to see the rest.</p>}
      </section>

      {sharing && <ShareFile bucketId={id} objectKey={sharing} onClose={() => setSharing(null)} />}

      {newFolder && (
        <Modal open onOpenChange={(o) => !o && setNewFolder(false)} title="New folder">
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              const name = (new FormData(e.currentTarget).get('name') as string).trim().replace(/\/+$/, '');
              if (name) mkdir.mutate(name);
            }}
          >
            <Field id="nf" label="Folder name"><input id="nf" name="name" className={inputCls} autoFocus /></Field>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setNewFolder(false)} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button>
              <button type="submit" disabled={mkdir.isPending} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">Create</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

function ShareFile({ bucketId, objectKey, onClose }: { bucketId: string; objectKey: string; onClose: () => void }) {
  const [hours, setHours] = useState('168');
  const [password, setPassword] = useState('');
  const [made, setMade] = useState<{ path: string; expiresAt: string; password: boolean } | null>(null);
  const create = useMutation({
    mutationFn: () => apiPost<{ path: string; expiresAt: string; password: boolean }>(`/s3/buckets/${bucketId}/shares`, { key: objectKey, expiresInHours: Number(hours), password: password || null }),
    onSuccess: (r) => setMade(r),
    onError: (e) => toast.error(errText(e)),
  });
  const link = made ? `${window.location.origin}${made.path}` : '';
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`Share ${base(objectKey)}`}>
      {!made ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <p className="text-xs text-muted-foreground">Anyone with the link can download this one file until it expires. The link goes through IronWatch, so it can be revoked at any time under Share links.</p>
          <div className="grid grid-cols-2 gap-3">
            <Field id="sh-exp" label="Expires in">
              <select id="sh-exp" value={hours} onChange={(e) => setHours(e.target.value)} className={inputCls}>
                <option value="1">1 hour</option>
                <option value="24">1 day</option>
                <option value="168">7 days</option>
                <option value="720">30 days</option>
              </select>
            </Field>
            <Field id="sh-pw" label="Password (optional)"><input id="sh-pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} autoComplete="new-password" /></Field>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-sm">Cancel</button>
            <button type="submit" disabled={create.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
              {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Make link
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Valid until {new Date(made.expiresAt).toLocaleString()}{made.password ? ', with the password you set' : ''}.</p>
          <div className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2">
            <code className="flex-1 break-all font-mono text-xs">{link}</code>
            <button onClick={() => navigator.clipboard.writeText(link).then(() => toast.success('Link copied'))} className="rounded p-1 text-muted-foreground hover:text-foreground" aria-label="Copy link"><Copy className="h-4 w-4" /></button>
          </div>
          <div className="flex justify-end">
            <button onClick={onClose} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">Done</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
