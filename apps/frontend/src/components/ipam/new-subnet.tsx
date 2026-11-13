'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { apiGet, apiPost } from '@/lib/api';
import { errText, Field, inputCls, Modal } from '@/components/locations/locations-shared';
import { PURPOSE } from '@/components/ipam/ipam-shared';

/** The "New subnet" form; a block inside a managed one becomes its child on the server. */
export function NewSubnet({ open, onOpenChange, initialCidr }: { open: boolean; onOpenChange: (o: boolean) => void; initialCidr?: string }) {
  const qc = useQueryClient();
  const blank = { cidr: initialCidr ?? '', name: '', vlan: '', gateway: '', purpose: 'public', location: '', scanEnabled: true, scanEveryHours: '6', autoImport: true };
  const [f, setF] = useState(blank);
  const { data: locations } = useQuery({ queryKey: ['location-names'], queryFn: () => apiGet<Array<{ name: string }>>('/locations/names'), enabled: open });
  const create = useMutation({
    mutationFn: () =>
      apiPost<{ id: string; parentId: string | null }>('/ipam/subnets', {
        cidr: f.cidr.trim(),
        name: f.name,
        gateway: f.gateway,
        purpose: f.purpose || null,
        location: f.location,
        vlan: f.vlan ? Number(f.vlan) : null,
        scanEnabled: f.scanEnabled,
        scanEveryHours: Number(f.scanEveryHours),
        autoImport: f.autoImport,
      }),
    onSuccess: (s) => {
      toast.success(s.parentId ? 'Subnet added inside its parent block' : 'Subnet added');
      qc.invalidateQueries({ queryKey: ['subnets'] });
      qc.invalidateQueries({ queryKey: ['subnet'] });
      setF(blank);
      onOpenChange(false);
    },
    onError: (e) => toast.error(errText(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open={open} onOpenChange={onOpenChange} title="New subnet">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (f.cidr.trim()) create.mutate();
        }}
      >
        <Field id="sn-cidr" label="Block" hint="Network and prefix, e.g. 163.227.190.0/24. A block inside one you already manage becomes its child.">
          <input id="sn-cidr" value={f.cidr} onChange={set('cidr')} className={`${inputCls} font-mono`} placeholder="163.227.190.0/24" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field id="sn-name" label="Name">
            <input id="sn-name" value={f.name} onChange={set('name')} className={inputCls} placeholder="Yotta public" />
          </Field>
          <Field id="sn-gw" label="Gateway">
            <input id="sn-gw" value={f.gateway} onChange={set('gateway')} className={`${inputCls} font-mono`} placeholder="163.227.190.1" />
          </Field>
          <Field id="sn-purpose" label="Use">
            <select id="sn-purpose" value={f.purpose} onChange={set('purpose')} className={inputCls}>
              {Object.entries(PURPOSE).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field id="sn-vlan" label="VLAN (optional)">
            <input id="sn-vlan" type="number" min={1} max={4094} value={f.vlan} onChange={set('vlan')} className={inputCls} />
          </Field>
        </div>
        <Field id="sn-loc" label="Location (optional)">
          <select id="sn-loc" value={f.location} onChange={set('location')} className={inputCls}>
            <option value="">—</option>
            {(locations ?? []).map((l) => (
              <option key={l.name} value={l.name}>
                {l.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-sm">
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={f.scanEnabled} onChange={(e) => setF({ ...f, scanEnabled: e.target.checked })} className="mt-0.5 accent-primary" />
            <span>
              Scan this block automatically
              <span className="block text-xs text-muted-foreground">A private block is scanned through the DC agent whose networks include it; a public one from IronWatch. What answers is classified by its management service (Redfish, IPMI), not by open ports alone. A child block is already covered by its parent&apos;s scan.</span>
            </span>
          </label>
          {f.scanEnabled && (
            <div className="grid grid-cols-2 gap-3 pl-6">
              <Field id="sn-every" label="Every">
                <select id="sn-every" value={f.scanEveryHours} onChange={(e) => setF({ ...f, scanEveryHours: e.target.value })} className={inputCls}>
                  <option value="1">hour</option>
                  <option value="6">6 hours</option>
                  <option value="24">day</option>
                  <option value="168">week</option>
                </select>
              </Field>
              <label className="flex items-start gap-2 pt-6">
                <input type="checkbox" checked={f.autoImport} onChange={(e) => setF({ ...f, autoImport: e.target.checked })} className="mt-0.5 accent-primary" />
                <span>
                  Add found devices to Servers
                  <span className="block text-xs text-muted-foreground">as &quot;discovered&quot;, for a person to complete</span>
                </span>
              </label>
            </div>
          )}
        </div>
        <button type="submit" disabled={!f.cidr.trim() || create.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Add subnet
        </button>
      </form>
    </Modal>
  );
}
