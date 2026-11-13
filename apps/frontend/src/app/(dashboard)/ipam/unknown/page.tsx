'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BookmarkCheck, Loader2, Network, Radio, ServerCog } from 'lucide-react';
import { apiGet, apiPost } from '@/lib/api';
import { cn } from '@/lib/utils';
import { errText, Field, inputCls, Modal, useIsAdmin } from '@/components/locations/locations-shared';
import { ago, IpamTabs, seenBy, UnknownDevice, useUnknownDevices } from '@/components/ipam/ipam-shared';

const TYPES: Array<[string, string]> = [
  ['SERVER', 'Server'],
  ['BMC', 'BMC (generic)'],
  ['IDRAC', 'Dell iDRAC'],
  ['ILO', 'HPE iLO'],
  ['OPENBMC', 'OpenBMC'],
  ['SWITCH', 'Switch'],
  ['PDU', 'PDU'],
  ['UPS', 'UPS'],
  ['STORAGE', 'Storage'],
  ['UNKNOWN', 'Not sure yet'],
];

/** The scan's guess at a device type, as a type of the Add form */
const guessType = (d: UnknownDevice) => {
  const scanned = d.scan?.type;
  if (scanned && TYPES.some(([k]) => k === scanned)) return scanned;
  return d.subnet?.purpose === 'ipmi' || d.subnet?.purpose === 'management' ? 'BMC' : 'UNKNOWN';
};

export default function UnknownDevicesPage() {
  const admin = useIsAdmin();
  const qc = useQueryClient();
  const { data, isLoading, isError } = useUnknownDevices();
  const [q, setQ] = useState('');
  const [block, setBlock] = useState('');
  const [adding, setAdding] = useState<UnknownDevice | null>(null);
  const [recording, setRecording] = useState<UnknownDevice | null>(null);

  const blocks = useMemo(() => {
    const m = new Map<string, { id: string; cidr: string; count: number }>();
    for (const d of data ?? []) {
      const key = d.subnet?.id ?? 'none';
      const cur = m.get(key) ?? { id: key, cidr: d.subnet?.cidr ?? 'Outside every managed block', count: 0 };
      cur.count++;
      m.set(key, cur);
    }
    return [...m.values()];
  }, [data]);
  const rows = (data ?? []).filter((d) => {
    if (block && (d.subnet?.id ?? 'none') !== block) return false;
    if (!q.trim()) return true;
    const s = q.trim().toLowerCase();
    return d.address.includes(s) || d.macs.some((m) => m.mac.includes(s) || m.vendor?.toLowerCase().includes(s)) || !!d.scan?.family?.toLowerCase().includes(s) || !!d.scan?.vendor?.toLowerCase().includes(s) || !!d.scan?.hostname?.toLowerCase().includes(s);
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['ipam-unknown'] });
    qc.invalidateQueries({ queryKey: ['subnets'] });
    qc.invalidateQueries({ queryKey: ['subnet'] });
    qc.invalidateQueries({ queryKey: ['assets'] });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Network className="h-6 w-6 text-primary" /> IP addresses
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Devices that answer on the network with no server in IronWatch behind them: seen in the ARP tables of switches and DC agents within the last week, on an address that is neither recorded nor set on any device, from a network card no server is known to have. Add each one as a server, or record its address as known so it stops showing here.
        </p>
      </div>

      <IpamTabs />

      <div className="flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} className={cn(inputCls, 'max-w-xs')} placeholder="Search address, MAC, maker, scan result" aria-label="Search unknown devices" />
        {blocks.length > 1 && (
          <select value={block} onChange={(e) => setBlock(e.target.value)} className={cn(inputCls, 'w-auto')} aria-label="Block">
            <option value="">All blocks</option>
            {blocks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.cidr} ({b.count})
              </option>
            ))}
          </select>
        )}
        {!!data?.length && (
          <span className="text-xs text-muted-foreground">
            {rows.length === data.length ? `${data.length} unknown device${data.length === 1 ? '' : 's'}` : `${rows.length} of ${data.length}`}
          </span>
        )}
      </div>

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        {isLoading ? (
          <p className="flex items-center gap-2 p-5 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </p>
        ) : isError ? (
          <p className="p-5 text-sm text-muted-foreground">Unknown devices need access to all servers; ask an administrator.</p>
        ) : !data?.length ? (
          <p className="p-6 text-sm text-muted-foreground">
            <Radio className="mr-2 inline h-4 w-4 text-primary" /> Nothing unknown on the network right now. Everything that answers is either a server in IronWatch or a recorded address.
          </p>
        ) : !rows.length ? (
          <p className="p-6 text-sm text-muted-foreground">Nothing matches that filter.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-5 py-3 font-medium">Address</th>
                  <th className="px-3 py-3 font-medium">MAC · maker</th>
                  <th className="px-3 py-3 font-medium">Scan says</th>
                  <th className="px-3 py-3 font-medium">Seen by</th>
                  <th className="px-3 py-3 font-medium">Seen</th>
                  {admin && <th className="px-3 py-3 text-right font-medium">Action</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.address} className="border-b border-border/60 align-top last:border-0 hover:bg-muted/30">
                    <td className="px-5 py-3">
                      <span className="font-mono font-medium">{d.address}</span>
                      <span className="block text-xs text-muted-foreground">
                        {d.subnet ? (
                          <Link href={`/ipam/${d.subnet.id}`} className="hover:text-foreground">
                            {d.subnet.cidr}
                            {d.subnet.name ? ` · ${d.subnet.name}` : ''}
                          </Link>
                        ) : (
                          'outside every managed block'
                        )}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      {d.macs.map((m) => (
                        <div key={m.mac} className="leading-tight">
                          <span className="font-mono text-xs">{m.mac}</span>
                          <span className={cn('block text-xs', m.vendor ? 'text-foreground' : 'text-muted-foreground')}>{m.vendor ?? 'maker not in the list'}</span>
                        </div>
                      ))}
                      {d.macs.length > 1 && <span className="mt-1 block text-[11px] text-amber-400">{d.macs.length} different cards answered on this address</span>}
                    </td>
                    <td className="px-3 py-3 text-xs">
                      {d.scan ? (
                        <>
                          <span className="font-medium">{[d.scan.family ?? d.scan.type, d.scan.vendor, d.scan.model].filter(Boolean).join(' · ') || 'answered'}</span>
                          {d.scan.hostname && <span className="block text-muted-foreground">{d.scan.hostname}</span>}
                          <span className="block text-muted-foreground">
                            {d.scan.openPorts.length ? `ports ${d.scan.openPorts.join(', ')}` : 'no open port found'}
                            {d.scan.confidence ? ` · ${d.scan.confidence} confidence` : ''} · {ago(d.scan.at)}
                          </span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">not scanned yet{d.subnet ? '' : ' (no block to scan)'}</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-xs text-muted-foreground">{d.macs.map(seenBy).join('; ')}</td>
                    <td className="px-3 py-3 text-xs text-muted-foreground">
                      {ago(d.lastSeenAt)}
                      {d.firstSeenAt !== d.lastSeenAt && <span className="block">first {ago(d.firstSeenAt)}</span>}
                    </td>
                    {admin && (
                      <td className="px-3 py-3 text-right">
                        <div className="inline-flex flex-col items-stretch gap-1">
                          <button onClick={() => setAdding(d)} className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-primary px-2.5 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90">
                            <ServerCog className="h-3.5 w-3.5" /> Add as server
                          </button>
                          <button onClick={() => setRecording(d)} disabled={!d.subnet} title={d.subnet ? undefined : 'Add a block that contains this address first'} className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs hover:bg-muted disabled:opacity-50">
                            <BookmarkCheck className="h-3.5 w-3.5" /> Record as known
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <p className="text-xs text-muted-foreground">The maker comes from the first half of the MAC address and a built-in list of data-centre makers; a maker that is not in the list shows as unknown. A locally-administered MAC was chosen by software (a virtual machine, container or bond).</p>

      {adding && <AddDevice device={adding} onClose={() => setAdding(null)} onDone={refresh} />}
      {recording && <RecordKnown device={recording} onClose={() => setRecording(null)} onDone={refresh} />}
    </div>
  );
}

function AddDevice({ device, onClose, onDone }: { device: UnknownDevice; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ type: guessType(device), hostname: device.scan?.hostname ?? '', mac: device.macs[0]?.mac ?? '' });
  const add = useMutation({
    mutationFn: () => apiPost<{ assetId: string; hostname: string }>('/ipam/unknown/add', { address: device.address, type: f.type, hostname: f.hostname.trim() || undefined, mac: f.mac || undefined }),
    onSuccess: (r) => {
      toast.success(`Added ${r.hostname} to Servers as discovered`);
      onDone();
      onClose();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const bmcBlock = device.subnet?.purpose === 'ipmi' || device.subnet?.purpose === 'management';
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`Add ${device.address} as a server`}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Field id="ad-type" label="What is it?" hint={bmcBlock ? 'This block is for BMCs, so the address becomes the BMC address of the new server.' : 'A BMC type gets the address as its BMC address; anything else as its IP.'}>
          <select id="ad-type" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} className={inputCls}>
            {TYPES.map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field id="ad-name" label="Name (optional)" hint="Empty = maker + address">
          <input id="ad-name" value={f.hostname} onChange={(e) => setF({ ...f, hostname: e.target.value })} className={inputCls} placeholder={`${device.scan?.family ?? device.macs[0]?.vendor ?? 'Device'} ${device.address}`} maxLength={120} />
        </Field>
        {device.macs.length > 1 && (
          <Field id="ad-mac" label="Network card">
            <select id="ad-mac" value={f.mac} onChange={(e) => setF({ ...f, mac: e.target.value })} className={`${inputCls} font-mono`}>
              {device.macs.map((m) => (
                <option key={m.mac} value={m.mac}>
                  {m.mac} {m.vendor ? `(${m.vendor})` : ''}
                </option>
              ))}
            </select>
          </Field>
        )}
        <p className="text-xs text-muted-foreground">It is added with the tag &quot;discovered&quot; and no login; open it afterwards to add the BMC login and confirm what it is. Its address is recorded in {device.subnet?.cidr ?? 'no block (none contains it)'}.</p>
        <button type="submit" disabled={add.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          {add.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Add to Servers
        </button>
      </form>
    </Modal>
  );
}

function RecordKnown({ device, onClose, onDone }: { device: UnknownDevice; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ description: '', status: 'RESERVED', customerId: '' });
  const { data: customers } = useQuery({ queryKey: ['customers'], queryFn: () => apiGet<Array<{ id: string; name: string }>>('/customers'), retry: false });
  const record = useMutation({
    mutationFn: () => apiPost('/ipam/unknown/record', { address: device.address, description: f.description.trim() || undefined, status: f.status, customerId: f.customerId || undefined }),
    onSuccess: () => {
      toast.success(`${device.address} recorded as known`);
      onDone();
      onClose();
    },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`Record ${device.address} as known`}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          record.mutate();
        }}
      >
        <Field id="rk-desc" label="What is it?" hint="e.g. core switch management, firewall, customer's own box">
          <input id="rk-desc" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} className={inputCls} placeholder="Known device (not managed here)" maxLength={200} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field id="rk-status" label="Record as">
            <select id="rk-status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} className={inputCls}>
              <option value="RESERVED">Reserved (ours, not a server)</option>
              <option value="ASSIGNED">Given out</option>
            </select>
          </Field>
          {!!customers?.length && (
            <Field id="rk-customer" label="Customer (optional)">
              <select id="rk-customer" value={f.customerId} onChange={(e) => setF({ ...f, customerId: e.target.value })} className={inputCls}>
                <option value="">—</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
        <p className="text-xs text-muted-foreground">The address is recorded in {device.subnet?.cidr} and no longer counts as unknown. Nothing is added to Servers.</p>
        <button type="submit" disabled={record.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          {record.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Record
        </button>
      </form>
    </Modal>
  );
}
