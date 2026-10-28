'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDistanceToNow, format } from 'date-fns';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { AlertCircle, Fan, Key, Loader2, RefreshCw, Thermometer, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { apiGet, apiPost } from '@/lib/api';

interface SwitchPort {
  name: string;
  description: string | null;
  status: 'up' | 'down' | 'disabled' | 'error';
  speedMbps: number | null;
  vlan: number | null;
  mode: string | null;
  inBps: number | null;
  outBps: number | null;
  neighbor: { systemName: string | null; port: string | null; chassisId: string | null; assetId?: string | null; hostname?: string | null } | null;
}

interface SwitchState {
  hasCredential: boolean;
  state: {
    collectedAt: string | null;
    error: string | null;
    system: { model: string | null; serial: string | null; eos: string | null; uptimeSec: number | null; macAddress: string | null } | null;
    ports: SwitchPort[] | null;
    environment: {
      temperatures: Array<{ name: string; celsius: number | null; limit: number | null; ok: boolean }>;
      fans: Array<{ name: string; status: string; speedPct: number | null; ok: boolean }>;
      powerSupplies: Array<{ name: string; model: string | null; status: string; watts: number | null; ok: boolean }>;
    } | null;
  } | null;
}

interface Usage {
  port: string;
  inTB: number;
  outTB: number;
  peakInBps: number | null;
  peakOutBps: number | null;
}

/** 2.5e9 → "2.50 Gb/s" */
export function bps(v: number | null | undefined) {
  if (v == null) return '—';
  const units = ['b/s', 'Kb/s', 'Mb/s', 'Gb/s', 'Tb/s'];
  let i = 0;
  let n = v;
  while (n >= 1000 && i < units.length - 1) {
    n /= 1000;
    i++;
  }
  return `${n.toFixed(n < 10 && i ? 2 : n < 100 && i ? 1 : 0)} ${units[i]}`;
}

const speed = (mbps: number | null) => (mbps == null ? '—' : mbps >= 1000 ? `${mbps / 1000}G` : `${mbps}M`);
const uptime = (s: number | null | undefined) => {
  if (!s) return '—';
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  return d ? `${d}d ${h}h` : `${h}h ${Math.floor((s % 3600) / 60)}m`;
};

const STATUS_STYLE: Record<SwitchPort['status'], { tile: string; label: string }> = {
  up: { tile: 'border-emerald-500/60 bg-emerald-500/20 text-emerald-700 dark:text-emerald-300', label: 'Up' },
  down: { tile: 'border-border bg-muted/60 text-muted-foreground', label: 'Down' },
  disabled: { tile: 'border-border bg-background text-muted-foreground/60 line-through', label: 'Disabled' },
  error: { tile: 'border-red-500/60 bg-red-500/20 text-red-700 dark:text-red-300', label: 'Error-disabled' },
};

/** Short label for a faceplate tile: Ethernet12/1 → 12/1, Management1 → M1 */
const short = (n: string) => n.replace(/^Ethernet/i, '').replace(/^Management/i, 'M').replace(/^Port-Channel/i, 'Po');

/** Ports, neighbours, traffic and health of an Arista switch (read through eAPI every 5 minutes). */
export function SwitchPorts({ assetId, onAddCredential }: { assetId: string; onAddCredential: () => void }) {
  const qc = useQueryClient();
  const [selected, setSelected] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'up' | 'linked'>('all');
  const month = format(new Date(), 'yyyy-MM');

  const { data, isLoading } = useQuery({ queryKey: ['switch', assetId], queryFn: () => apiGet<SwitchState>(`/switches/${assetId}`), refetchInterval: 60_000 });
  const { data: usage } = useQuery({
    queryKey: ['switch-usage', assetId, month],
    queryFn: () => apiGet<Usage[]>(`/switches/${assetId}/usage`, { month }),
    enabled: !!data?.state?.ports,
  });
  const { data: traffic } = useQuery({
    queryKey: ['switch-traffic', assetId, selected],
    queryFn: () => apiGet<Array<{ at: string; inBps: number; outBps: number }>>(`/switches/${assetId}/traffic`, { port: selected, hours: 24 }),
    enabled: !!selected,
  });
  const refresh = useMutation({
    mutationFn: () => apiPost<{ ok: boolean; ports?: number; error?: string }>(`/switches/${assetId}/refresh`),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['switch', assetId] });
      qc.invalidateQueries({ queryKey: ['asset', assetId] });
      if (r.ok) toast.success(`Read ${r.ports} ports from the switch`);
      else toast.error(`Could not read the switch: ${r.error}`);
    },
  });

  if (isLoading) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading switch…</div>;

  if (!data?.hasCredential)
    return (
      <div className="rounded-xl border border-dashed border-border p-6 text-center">
        <Key className="mx-auto h-6 w-6 text-muted-foreground" />
        <p className="mt-2 text-sm font-medium text-foreground">Add the switch&apos;s eAPI login to see its ports</p>
        <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
          IronWatch reads Arista switches through eAPI (HTTPS). A read-only user is enough, e.g. on the switch: <code className="font-mono">username ironwatch role network-operator secret …</code> and <code className="font-mono">management api http-commands / no shutdown</code>.
        </p>
        <button onClick={onAddCredential} className="mt-3 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">
          Add eAPI credential
        </button>
      </div>
    );

  const s = data.state;
  const ports = s?.ports ?? [];
  const env = s?.environment;
  const up = ports.filter((p) => p.status === 'up').length;
  const linked = ports.filter((p) => p.neighbor?.assetId).length;
  const front = ports.filter((p) => /^Ethernet/i.test(p.name));
  const shown = ports.filter((p) => (filter === 'up' ? p.status === 'up' : filter === 'linked' ? !!p.neighbor?.assetId : true));
  const usageByPort = new Map((usage ?? []).map((u) => [u.port, u]));
  const sel = ports.find((p) => p.name === selected);

  return (
    <div className="space-y-5">
      {/* Summary */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <dl className="grid flex-1 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            ['Model', s?.system?.model],
            ['Serial', s?.system?.serial],
            ['EOS', s?.system?.eos],
            ['Uptime', uptime(s?.system?.uptimeSec)],
            ['Ports up', ports.length ? `${up} / ${ports.length}` : null],
            ['Linked to servers', ports.length ? String(linked) : null],
          ].map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">{k}</dt>
              <dd className="mt-1 truncate font-mono text-[13px] text-foreground" title={v || undefined}>{v || '—'}</dd>
            </div>
          ))}
        </dl>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {s?.collectedAt && <span>Read {formatDistanceToNow(new Date(s.collectedAt), { addSuffix: true })}</span>}
          <button
            onClick={() => refresh.mutate()}
            disabled={refresh.isPending}
            className="flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-sm text-foreground hover:bg-accent disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refresh.isPending ? 'animate-spin' : ''}`} /> Read now
          </button>
        </div>
      </div>

      {s?.error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Last read failed: {s.error}
            {s.collectedAt && ` — showing data from ${format(new Date(s.collectedAt), 'MMM d, HH:mm')}`}
          </span>
        </div>
      )}

      {!ports.length && !s?.error && <p className="text-sm text-muted-foreground">Not read yet. Click &quot;Read now&quot;, or wait up to 5 minutes.</p>}

      {/* Health */}
      {env && (env.powerSupplies.length > 0 || env.fans.length > 0 || env.temperatures.length > 0) && (
        <div className="flex flex-wrap gap-2 text-xs">
          {env.powerSupplies.map((p) => (
            <span key={p.name} title={p.model ?? undefined} className={`flex items-center gap-1 rounded-md border px-2 py-1 ${p.ok ? 'border-border text-foreground' : 'border-red-500/50 bg-red-500/10 text-red-700 dark:text-red-300'}`}>
              <Zap className="h-3 w-3" /> {p.name}: {p.ok ? (p.watts != null ? `${Math.round(p.watts)} W` : 'OK') : p.status}
            </span>
          ))}
          {env.fans.map((f) => (
            <span key={f.name} className={`flex items-center gap-1 rounded-md border px-2 py-1 ${f.ok ? 'border-border text-foreground' : 'border-red-500/50 bg-red-500/10 text-red-700 dark:text-red-300'}`}>
              <Fan className="h-3 w-3" /> Fan {f.name}: {f.ok ? (f.speedPct != null ? `${f.speedPct}%` : 'OK') : f.status}
            </span>
          ))}
          {env.temperatures.map((t) => (
            <span key={t.name} className={`flex items-center gap-1 rounded-md border px-2 py-1 ${t.ok ? 'border-border text-foreground' : 'border-red-500/50 bg-red-500/10 text-red-700 dark:text-red-300'}`}>
              <Thermometer className="h-3 w-3" /> {t.name}: {t.celsius != null ? `${Math.round(t.celsius)}°C` : '—'}
              {t.limit != null && <span className="text-muted-foreground">/ {t.limit}°C</span>}
            </span>
          ))}
        </div>
      )}

      {/* Faceplate */}
      {front.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-border bg-muted/30 p-3">
          <div className="grid min-w-[560px] grid-flow-col grid-rows-2 gap-1.5" style={{ gridTemplateColumns: `repeat(${Math.ceil(front.length / 2)}, minmax(0, 1fr))` }}>
            {front.map((p) => (
              <button
                key={p.name}
                onClick={() => setSelected(p.name === selected ? null : p.name)}
                title={`${p.name} · ${STATUS_STYLE[p.status].label}${p.neighbor ? ` · ${p.neighbor.hostname ?? p.neighbor.systemName}` : ''}${p.description ? ` · ${p.description}` : ''}`}
                className={`relative rounded-md border px-1 py-1.5 text-center font-mono text-[10px] transition-transform hover:-translate-y-0.5 ${STATUS_STYLE[p.status].tile} ${selected === p.name ? 'ring-2 ring-primary' : ''}`}
              >
                {short(p.name)}
                {p.neighbor?.assetId && <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-primary" aria-label="Linked to a server" />}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">Green: link up · Grey: no link · Red: error-disabled · Dot: plugged into a server in IronWatch. Click a port for its traffic.</p>
        </div>
      )}

      {/* Selected port traffic */}
      {sel && (
        <div className="rounded-xl border border-border p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-mono text-sm font-semibold text-foreground">{sel.name}</h3>
            <span className="text-xs text-muted-foreground">
              Now: in {bps(sel.inBps)} · out {bps(sel.outBps)}
              {usageByPort.get(sel.name) && ` · this month ${usageByPort.get(sel.name)!.inTB} TB in, ${usageByPort.get(sel.name)!.outTB} TB out`}
            </span>
          </div>
          {traffic && traffic.length > 1 ? (
            <div className="mt-3 h-48">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={traffic.map((t) => ({ ...t, time: format(new Date(t.at), 'HH:mm') }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="time" tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} minTickGap={30} />
                  <YAxis tickFormatter={(v) => bps(v).replace('/s', '')} tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} width={72} />
                  <Tooltip formatter={(v: number, n: string) => [bps(v), n === 'inBps' ? 'In' : 'Out']} contentStyle={{ background: 'hsl(var(--popover))', border: '1px solid hsl(var(--border))', borderRadius: 8, fontSize: 12 }} />
                  <Line type="monotone" dataKey="inBps" stroke="#06b6d4" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="outBps" stroke="#a855f7" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">The graph fills in as IronWatch reads the switch every 5 minutes (last 24 hours).</p>
          )}
        </div>
      )}

      {/* Port table */}
      {ports.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'up', 'linked'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${filter === f ? 'bg-primary text-primary-foreground' : 'border border-border text-muted-foreground hover:bg-accent'}`}
              >
                {f === 'all' ? `All (${ports.length})` : f === 'up' ? `Link up (${up})` : `Servers (${linked})`}
              </button>
            ))}
          </div>
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-muted/50 text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Port</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Speed</th>
                  <th className="px-3 py-2">VLAN</th>
                  <th className="px-3 py-2">Connected to</th>
                  <th className="px-3 py-2 text-right">In</th>
                  <th className="px-3 py-2 text-right">Out</th>
                  <th className="px-3 py-2 text-right">This month</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {shown.map((p) => {
                  const u = usageByPort.get(p.name);
                  return (
                    <tr key={p.name} onClick={() => setSelected(p.name)} className={`cursor-pointer hover:bg-accent/50 ${selected === p.name ? 'bg-accent/40' : ''}`}>
                      <td className="px-3 py-2">
                        <div className="font-mono text-foreground">{p.name}</div>
                        {p.description && <div className="text-xs text-muted-foreground">{p.description}</div>}
                      </td>
                      <td className="px-3 py-2">
                        <span className={`rounded-md border px-1.5 py-0.5 text-xs ${STATUS_STYLE[p.status].tile}`}>{STATUS_STYLE[p.status].label}</span>
                      </td>
                      <td className="px-3 py-2 font-mono text-xs">{speed(p.speedMbps)}</td>
                      <td className="px-3 py-2 font-mono text-xs">{p.mode === 'trunk' ? 'trunk' : (p.vlan ?? '—')}</td>
                      <td className="px-3 py-2 text-xs">
                        {p.neighbor ? (
                          p.neighbor.assetId ? (
                            <Link href={`/assets/${p.neighbor.assetId}`} onClick={(e) => e.stopPropagation()} className="font-medium text-primary hover:underline">
                              {p.neighbor.hostname ?? p.neighbor.systemName}
                            </Link>
                          ) : (
                            <span className="text-foreground" title={p.neighbor.chassisId ?? undefined}>{p.neighbor.systemName ?? p.neighbor.chassisId}</span>
                          )
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                        {p.neighbor?.port && <span className="text-muted-foreground"> · {p.neighbor.port}</span>}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-xs tabular-nums">{p.status === 'up' ? bps(p.inBps) : '—'}</td>
                      <td className="px-3 py-2 text-right font-mono text-xs tabular-nums">{p.status === 'up' ? bps(p.outBps) : '—'}</td>
                      <td className="px-3 py-2 text-right font-mono text-xs tabular-nums">{u ? `${(u.inTB + u.outTB).toFixed(2)} TB` : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

/** On a server: which switch ports it is plugged into (from the switches' LLDP). */
export function SwitchConnections({ assetId, hideEmpty = false }: { assetId: string; hideEmpty?: boolean }) {
  const { data, isError } = useQuery({
    queryKey: ['switch-connections', assetId],
    queryFn: () => apiGet<Array<{ switchId: string; switchName: string | null; port: string; status: string; speedMbps: number | null; vlan: number | null; serverPort: string | null }>>(`/switches/servers/${assetId}/connections`),
    retry: false,
  });
  if (isError || !data?.length) return hideEmpty ? null : <span className="text-muted-foreground">None found</span>;
  return (
    <span className="flex flex-wrap gap-1.5">
      {data.map((c) => (
        <Link
          key={`${c.switchId}-${c.port}`}
          href={`/assets/${c.switchId}?tab=ports`}
          title={`${c.serverPort ? `Server port ${c.serverPort} · ` : ''}${c.status}${c.speedMbps ? ` · ${speed(c.speedMbps)}` : ''}${c.vlan ? ` · VLAN ${c.vlan}` : ''}`}
          className="flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 font-mono text-xs hover:border-primary/50"
        >
          <span className={`h-1.5 w-1.5 rounded-full ${c.status === 'up' ? 'bg-emerald-500' : 'bg-muted-foreground/50'}`} />
          {c.switchName ?? 'switch'} {c.port}
        </Link>
      ))}
    </span>
  );
}
