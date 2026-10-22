'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, FileSpreadsheet, FileText, HardDrive, Loader2, MemoryStick, Send, Server, Tag } from 'lucide-react';
import { InventoryShell, FleetFilterBar } from '@/components/inventory/inventory-shell';
import { downloadReport, useFleetServers, type FleetFilters } from '@/hooks/use-fleet';
import { apiGet, apiPost } from '@/lib/api';
import { UptimeReport } from '@/components/sla/uptime-report';
import { BusinessReports } from '@/components/reports/business-reports';
import { useIsAdmin } from '@/components/locations/locations-shared';

type ReportType = 'servers' | 'memory' | 'storage' | 'assets';
type Format = 'pdf' | 'xlsx' | 'csv';

const CARDS: Array<{ type: ReportType; title: string; icon: React.ElementType; body: string; rows: string }> = [
  {
    type: 'servers',
    title: 'Server inventory',
    icon: Server,
    body: 'One line per server: IP and BMC address, CPU and cores, memory, storage with drive types and RAID, vendor, model, serial, BIOS and BMC firmware, location, health.',
    rows: 'one row per server',
  },
  {
    type: 'memory',
    title: 'RAM inventory',
    icon: MemoryStick,
    body: 'Every installed memory module with its server name and IP: slot, size, type, speed, manufacturer, part number, serial and health. Empty slots are counted in the total line.',
    rows: 'one row per installed DIMM',
  },
  {
    type: 'storage',
    title: 'Storage inventory',
    icon: HardDrive,
    body: 'Every drive with its server name and IP: type (NVMe / SSD / HDD), protocol, capacity, RAID group, model, manufacturer, serial, SSD life left and health.',
    rows: 'one row per drive',
  },
  {
    type: 'assets',
    title: 'Asset register',
    icon: Tag,
    body: 'Server name, IP, asset tag, serial, vendor and model, purchase date, warranty expiry and status, rack position and height, for audits and renewals.',
    rows: 'one row per server',
  },
];

const FORMATS: Array<{ f: Format; label: string; icon: React.ElementType }> = [
  { f: 'pdf', label: 'PDF', icon: FileText },
  { f: 'xlsx', label: 'Excel', icon: FileSpreadsheet },
  { f: 'csv', label: 'CSV', icon: Download },
];

export default function ReportCenterPage() {
  const [filters, setFilters] = useState<FleetFilters>({});
  const admin = useIsAdmin();
  const { data } = useFleetServers(filters);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (type: ReportType, f: Format) => {
    setBusy(`${type}:${f}`);
    try {
      await downloadReport(type, f, filters);
      toast.success('Report downloaded');
    } catch {
      toast.error('Could not create the report. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const [sending, setSending] = useState(false);
  const sendNow = async () => {
    setSending(true);
    try {
      const r = await apiPost<{ sent: number }>('/inventory/reports/send', undefined, { timeout: 120_000 });
      toast.success(`Weekly report sent to ${r.sent} channel${r.sent === 1 ? '' : 's'}`);
    } catch (err) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error(msg || 'Could not send the report');
    } finally {
      setSending(false);
    }
  };

  // Only admins can list customers; others simply get no customer filter
  const { data: customers } = useQuery({ queryKey: ['customers'], queryFn: () => apiGet<Array<{ id: string; name: string }>>('/customers'), retry: false });

  const scoped = Object.values(filters).some((v) => v !== undefined && v !== '');

  return (
    <InventoryShell title="Report Center" subtitle="Download the whole data center's hardware inventory as PDF, Excel or CSV">
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">
          Reports cover{' '}
          <span className="font-medium text-foreground">
            {scoped ? `${data?.items.length ?? '…'} of ${data?.total ?? '…'} servers (filtered)` : `all ${data?.total ?? '…'} servers`}
          </span>
          . Narrow them down with the filters if you need a single data center, rack or vendor.
        </p>
        <FleetFilterBar value={filters} onChange={setFilters} />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {CARDS.map((r) => (
          <section key={r.type} className="flex flex-col rounded-xl border border-border bg-card p-5">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <r.icon className="h-4.5 w-4.5" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-foreground">{r.title}</h2>
                <p className="text-xs text-muted-foreground">{r.rows}</p>
              </div>
            </div>
            <p className="mt-3 flex-1 text-sm text-muted-foreground">{r.body}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              {FORMATS.map(({ f, label, icon: Icon }) => (
                <button
                  key={f}
                  onClick={() => run(r.type, f)}
                  disabled={!!busy}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50 ${
                    f === 'pdf' ? 'bg-primary text-primary-foreground hover:opacity-90' : 'border border-border text-foreground hover:bg-muted'
                  }`}
                >
                  {busy === `${r.type}:${f}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
                  {label}
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>

      <UptimeReport customers={customers} />

      {admin && <BusinessReports />}

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-5">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Send className="h-4 w-4 text-primary" /> Weekly report to your alert channels
          </h2>
          <p className="mt-0.5 max-w-2xl text-xs text-muted-foreground">
            Every Monday at 09:00 IST IronWatch sends a summary (servers, health, warranty, hardware changes of the week) to the alert channels;
            Telegram and email also get the server inventory PDF. Email needs SMTP set up on the server.
          </p>
        </div>
        <button
          onClick={sendNow}
          disabled={sending}
          className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-50"
        >
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send now
        </button>
      </section>

      <p className="text-xs text-muted-foreground">
        Hardware comes from each server&apos;s last BMC read; press Sync all first for fresh data. Operating-system figures (CPU usage, free RAM, disk free space) are not visible to the BMC and are not in these reports.
      </p>
    </InventoryShell>
  );
}
