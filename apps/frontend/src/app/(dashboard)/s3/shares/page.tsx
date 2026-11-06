'use client';

import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowLeft, Copy, Link2, Loader2, Trash2 } from 'lucide-react';
import { apiDelete, apiGet } from '@/lib/api';
import { errText } from '@/components/locations/locations-shared';
import { ago } from '@/components/s3/s3-shared';

interface Share {
  id: string;
  objectKey: string;
  path: string;
  password: boolean;
  expiresAt: string;
  downloads: number;
  revokedAt: string | null;
  createdAt: string;
  state: 'active' | 'expired' | 'revoked';
  bucket: { id: string; name: string };
}

export default function SharesPage() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['s3-shares'], queryFn: () => apiGet<Share[]>('/s3/shares') });
  const revoke = useMutation({
    mutationFn: (id: string) => apiDelete(`/s3/shares/${id}`),
    onSuccess: () => {
      toast.success('Link revoked');
      qc.invalidateQueries({ queryKey: ['s3-shares'] });
    },
    onError: (e) => toast.error(errText(e)),
  });
  const copy = (path: string) => navigator.clipboard.writeText(`${window.location.origin}${path}`).then(() => toast.success('Link copied'));

  return (
    <div className="space-y-6">
      <Link href="/s3" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> S3 Workspace
      </Link>
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight"><Link2 className="h-6 w-6 text-primary" /> Share links</h1>
        <p className="mt-1 text-sm text-muted-foreground">Links to single files for people without an account. They expire, may need a password, and stop working the moment they are revoked, because every download goes through IronWatch.</p>
      </div>
      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-5 py-3 font-medium">File</th>
                <th className="px-3 py-3 font-medium">Bucket</th>
                <th className="px-3 py-3 font-medium">Expires</th>
                <th className="px-3 py-3 text-right font-medium">Downloads</th>
                <th className="px-3 py-3 font-medium">State</th>
                <th className="w-20" />
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={6} className="px-5 py-6 text-muted-foreground"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading…</td></tr>
              ) : !data?.length ? (
                <tr><td colSpan={6} className="px-5 py-8 text-center text-muted-foreground">No links yet. Open a bucket and use Share on a file.</td></tr>
              ) : (
                data.map((s) => (
                  <tr key={s.id} className={`border-b border-border/60 last:border-0 ${s.state !== 'active' ? 'opacity-50' : ''}`}>
                    <td className="px-5 py-3 font-mono text-xs">{s.objectKey}{s.password && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 font-sans text-[10px] text-muted-foreground">password</span>}</td>
                    <td className="px-3 py-3 font-mono text-xs">{s.bucket.name}</td>
                    <td className="px-3 py-3 text-muted-foreground">{new Date(s.expiresAt).toLocaleString()}<span className="block text-xs">made {ago(s.createdAt)}</span></td>
                    <td className="px-3 py-3 text-right tabular-nums">{s.downloads}</td>
                    <td className="px-3 py-3">
                      <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${s.state === 'active' ? 'bg-emerald-500/15 text-emerald-400' : 'bg-muted text-muted-foreground'}`}>{s.state}</span>
                    </td>
                    <td className="pr-4 text-right">
                      {s.state === 'active' && (
                        <span className="inline-flex gap-1">
                          <button onClick={() => copy(s.path)} className="rounded p-1 text-muted-foreground hover:text-foreground" aria-label="Copy link"><Copy className="h-4 w-4" /></button>
                          <button onClick={() => confirm('Revoke this link? Whoever has it cannot download any more.') && revoke.mutate(s.id)} className="rounded p-1 text-muted-foreground hover:text-red-400" aria-label="Revoke link"><Trash2 className="h-4 w-4" /></button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
