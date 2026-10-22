'use client';

import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiPost } from '@/lib/api';
import { useAgents } from '@/hooks/use-agents';
import { assetTypeLabel } from '@/components/assets/asset-type-icon';

const TYPES = ['SERVER', 'ILO', 'IDRAC', 'BMC', 'OPENBMC', 'STORAGE', 'SWITCH', 'PDU', 'UPS', 'BLADE_CHASSIS', 'VMWARE_HOST', 'PROXMOX_NODE'] as const;
const KEEP = '__keep__';
const inputCls = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';
const splitTags = (s: string) => s.split(',').map((t) => t.trim()).filter(Boolean);

/** One change applied to many servers. Empty fields are left as they are. */
export function BulkEditDialog({ ids, open, onOpenChange, onDone }: { ids: string[]; open: boolean; onOpenChange: (o: boolean) => void; onDone?: () => void }) {
  const qc = useQueryClient();
  const { data: agents } = useAgents();
  const [f, setF] = useState({ datacenter: '', rack: '', type: KEEP, vendor: '', model: '', agent: KEEP, heightU: '', purchaseDate: '', warrantyExpiry: '', addTags: '', removeTags: '' });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setF({ datacenter: '', rack: '', type: KEEP, vendor: '', model: '', agent: KEEP, heightU: '', purchaseDate: '', warrantyExpiry: '', addTags: '', removeTags: '' });
  }, [open]);

  const set = {
    ...(f.datacenter.trim() && { datacenter: f.datacenter.trim() }),
    ...(f.rack.trim() && { rack: f.rack.trim() }),
    ...(f.type !== KEEP && { type: f.type }),
    ...(f.vendor.trim() && { vendor: f.vendor.trim() }),
    ...(f.model.trim() && { model: f.model.trim() }),
    ...(f.agent !== KEEP && { agentId: f.agent }),
    ...(/^\d+$/.test(f.heightU) && +f.heightU >= 1 && +f.heightU <= 60 && { heightU: Number(f.heightU) }),
    ...(f.purchaseDate && { purchaseDate: f.purchaseDate }),
    ...(f.warrantyExpiry && { warrantyExpiry: f.warrantyExpiry }),
  };
  const addTags = splitTags(f.addTags);
  const removeTags = splitTags(f.removeTags);
  const nothing = Object.keys(set).length === 0 && addTags.length === 0 && removeTags.length === 0;

  const save = async () => {
    setSaving(true);
    try {
      await apiPost('/asset-import/bulk-update', { ids, set, addTags, removeTags });
      qc.invalidateQueries({ queryKey: ['assets'] });
      qc.invalidateQueries({ queryKey: ['asset'] });
      toast.success(`${ids.length} server${ids.length === 1 ? '' : 's'} updated`);
      onOpenChange(false);
      onDone?.();
    } catch (err) {
      const msg = err instanceof AxiosError ? (err.response?.data as { message?: string | string[] })?.message ?? err.message : String(err);
      toast.error(`Update failed: ${msg}`);
    } finally {
      setSaving(false);
    }
  };

  const field = (id: string, label: string, el: React.ReactNode) => (
    <label htmlFor={id} className="space-y-1 text-sm">
      <span className="font-medium text-foreground">{label}</span>
      {el}
    </label>
  );

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-background/60 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-card p-6 shadow-xl">
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="text-lg font-semibold text-foreground">Edit {ids.length} servers</Dialog.Title>
              <Dialog.Description className="text-xs text-muted-foreground">Only the fields you fill in change; empty fields keep each server&apos;s own value.</Dialog.Description>
            </div>
            <Dialog.Close className="rounded-md p-1 text-muted-foreground hover:bg-accent" aria-label="Close">
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {field('bulk-datacenter', 'Datacenter', <input id="bulk-datacenter" value={f.datacenter} maxLength={60} onChange={(e) => setF({ ...f, datacenter: e.target.value })} placeholder="keep" className={inputCls} />)}
            {field('bulk-rack', 'Rack', <input id="bulk-rack" value={f.rack} maxLength={40} onChange={(e) => setF({ ...f, rack: e.target.value })} placeholder="keep" className={inputCls} />)}
            {field(
              'bulk-type',
              'Type',
              <select id="bulk-type" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} className={inputCls}>
                <option value={KEEP}>keep</option>
                {TYPES.map((t) => (
                  <option key={t} value={t}>
                    {assetTypeLabel(t)}
                  </option>
                ))}
              </select>,
            )}
            {field(
              'bulk-agent',
              'Reached via',
              <select id="bulk-agent" value={f.agent} onChange={(e) => setF({ ...f, agent: e.target.value })} className={inputCls}>
                <option value={KEEP}>keep</option>
                <option value="">Directly from IronWatch</option>
                {agents?.map((a) => (
                  <option key={a.id} value={a.id}>
                    DC agent: {a.name}
                  </option>
                ))}
              </select>,
            )}
            {field('bulk-vendor', 'Vendor', <input id="bulk-vendor" value={f.vendor} maxLength={100} onChange={(e) => setF({ ...f, vendor: e.target.value })} placeholder="keep" className={inputCls} />)}
            {field('bulk-model', 'Model', <input id="bulk-model" value={f.model} maxLength={150} onChange={(e) => setF({ ...f, model: e.target.value })} placeholder="keep" className={inputCls} />)}
            {field('bulk-height', 'Height (U)', <input id="bulk-height" type="number" min={1} max={60} value={f.heightU} onChange={(e) => setF({ ...f, heightU: e.target.value })} placeholder="keep" className={inputCls} />)}
            <div className="hidden sm:block" />
            {field('bulk-purchase', 'Purchase date', <input id="bulk-purchase" type="date" value={f.purchaseDate} onChange={(e) => setF({ ...f, purchaseDate: e.target.value })} className={inputCls} />)}
            {field('bulk-warranty', 'Warranty expiry', <input id="bulk-warranty" type="date" value={f.warrantyExpiry} onChange={(e) => setF({ ...f, warrantyExpiry: e.target.value })} className={inputCls} />)}
            {field('bulk-add-tags', 'Add tags', <input id="bulk-add-tags" value={f.addTags} onChange={(e) => setF({ ...f, addTags: e.target.value })} placeholder="e.g. Production, GPU" className={inputCls} />)}
            {field('bulk-remove-tags', 'Remove tags', <input id="bulk-remove-tags" value={f.removeTags} onChange={(e) => setF({ ...f, removeTags: e.target.value })} placeholder="e.g. Test" className={inputCls} />)}
          </div>

          <div className="mt-6 flex justify-end gap-2">
            <Dialog.Close className="rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-accent">Cancel</Dialog.Close>
            <button type="button" onClick={save} disabled={saving || nothing} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50">
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Apply to {ids.length} server{ids.length === 1 ? '' : 's'}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
