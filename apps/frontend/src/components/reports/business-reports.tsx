'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Building2, ClipboardList, Download, FileSpreadsheet, FileText, LayoutDashboard, Loader2 } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

const CARDS = [
  { type: 'clients', title: 'Clients', icon: Building2, body: 'Every client with billing id, servers, active and suspended orders, portal logins and the monthly value of their active orders.' },
  { type: 'orders', title: 'Orders', icon: ClipboardList, body: 'Every order with client, servers or colocation space, status, price, billing cycle and dates.' },
  { type: 'general', title: 'General', icon: LayoutDashboard, body: 'One page about the whole operation: devices up and down, devices by type, each location, clients, orders, IP blocks and open alerts.' },
] as const;
const FORMATS = [
  ['pdf', 'PDF', FileText],
  ['xlsx', 'Excel', FileSpreadsheet],
  ['csv', 'CSV', Download],
] as const;

/** Business reports for admins (they include prices). */
export function BusinessReports() {
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (type: string, format: string) => {
    setBusy(`${type}:${format}`);
    try {
      const res = await api.get(`/reports/${type}`, { params: { format }, responseType: 'blob', timeout: 120_000 });
      const name = String(res.headers['content-disposition'] ?? '').match(/filename="([^"]+)"/)?.[1] ?? `ironwatch-${type}.${format}`;
      const url = URL.createObjectURL(res.data as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      toast.error('Could not create the report. Try again.');
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="grid gap-4 md:grid-cols-3">
      {CARDS.map((r) => (
        <section key={r.type} className="flex flex-col rounded-xl border border-border bg-card p-5">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <r.icon className="h-4.5 w-4.5" />
            </span>
            <h2 className="text-sm font-semibold">{r.title} report</h2>
          </div>
          <p className="mt-3 flex-1 text-sm text-muted-foreground">{r.body}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {FORMATS.map(([f, label, Icon]) => (
              <button
                key={f}
                onClick={() => run(r.type, f)}
                disabled={!!busy}
                className={cn('inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50', f === 'pdf' ? 'bg-primary text-primary-foreground hover:opacity-90' : 'border border-border text-foreground hover:bg-muted')}
              >
                {busy === `${r.type}:${f}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />} {label}
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
