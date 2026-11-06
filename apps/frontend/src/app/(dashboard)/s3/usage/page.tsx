'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, BarChart3, Download, Loader2 } from 'lucide-react';
import { api, apiGet } from '@/lib/api';
import { fmtBytes } from '@/components/s3/s3-shared';

interface Usage {
  bucketId: string;
  name: string;
  node: string;
  bytes: number;
  objects: number;
  avgBytes: number;
  egressBytes: number;
  downloads: number;
  days: Array<{ date: string; bytes: number; objects: number; egressBytes: number; downloads: number }>;
}

export default function UsagePage() {
  const [days, setDays] = useState('30');
  const { data, isLoading } = useQuery({ queryKey: ['s3-usage', days], queryFn: () => apiGet<Usage[]>('/s3/usage', { days }) });
  const total = (data ?? []).reduce((t, b) => ({ bytes: t.bytes + b.bytes, avg: t.avg + b.avgBytes, egress: t.egress + b.egressBytes, downloads: t.downloads + b.downloads }), { bytes: 0, avg: 0, egress: 0, downloads: 0 });
  const csv = async () => {
    const res = await api.get('/s3/usage.csv', { params: { days }, responseType: 'blob' });
    const url = URL.createObjectURL(res.data as Blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `s3-usage-${days}d.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  return (
    <div className="space-y-6">
      <Link href="/s3" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> S3 Workspace
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight"><BarChart3 className="h-6 w-6 text-primary" /> Usage</h1>
          <p className="mt-1 text-sm text-muted-foreground">What each bucket holds, day by day, and what left it through IronWatch (file manager and share links). Downloads straight from the S3 endpoint by other tools are not counted here.</p>
        </div>
        <div className="flex gap-2">
          <select value={days} onChange={(e) => setDays(e.target.value)} className="rounded-lg border border-border bg-background px-3 py-2 text-sm">
            <option value="7">7 days</option>
            <option value="30">30 days</option>
            <option value="90">90 days</option>
          </select>
          <button onClick={csv} className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm hover:bg-muted"><Download className="h-4 w-4" /> CSV</button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ['Stored now', fmtBytes(total.bytes)],
          [`Average stored, ${days} days`, fmtBytes(total.avg)],
          [`Egress through IronWatch, ${days} days`, fmtBytes(total.egress)],
          ['Downloads', total.downloads.toLocaleString()],
        ].map(([label, value]) => (
          <div key={label} className="rounded-2xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="mt-1 text-2xl font-bold tabular-nums">{value}</p>
          </div>
        ))}
      </div>

      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-5 py-3 font-medium">Bucket</th>
                <th className="px-3 py-3 text-right font-medium">Stored now</th>
                <th className="px-3 py-3 text-right font-medium">Objects</th>
                <th className="px-3 py-3 text-right font-medium">Average stored</th>
                <th className="px-3 py-3 text-right font-medium">Egress</th>
                <th className="px-3 py-3 text-right font-medium">Downloads</th>
                <th className="px-3 py-3 font-medium">Trend</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr><td colSpan={7} className="px-5 py-6 text-muted-foreground"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading…</td></tr>
              ) : !data?.length ? (
                <tr><td colSpan={7} className="px-5 py-8 text-center text-muted-foreground">No buckets yet.</td></tr>
              ) : (
                data.map((b) => {
                  const max = Math.max(1, ...b.days.map((d) => d.bytes));
                  return (
                    <tr key={b.bucketId} className="border-b border-border/60 last:border-0">
                      <td className="px-5 py-3"><span className="font-mono font-medium">{b.name}</span><span className="block text-xs text-muted-foreground">{b.node}</span></td>
                      <td className="px-3 py-3 text-right tabular-nums">{fmtBytes(b.bytes)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{b.objects.toLocaleString()}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{fmtBytes(b.avgBytes)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{fmtBytes(b.egressBytes)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{b.downloads.toLocaleString()}</td>
                      <td className="px-3 py-3">
                        <div className="flex h-6 items-end gap-px" title="Stored bytes per day">
                          {b.days.map((d) => (
                            <span key={d.date} className="w-1.5 rounded-sm bg-primary/60" style={{ height: `${Math.max(8, Math.round((d.bytes / max) * 100))}%` }} title={`${d.date}: ${fmtBytes(d.bytes)}`} />
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
