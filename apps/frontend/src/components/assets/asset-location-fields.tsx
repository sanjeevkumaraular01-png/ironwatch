'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Loader2, Pencil, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiGet, apiPatch } from '@/lib/api';

/** Tags people commonly use to group servers; any other text works too. */
const SUGGESTED_TAGS = ['Production', 'Staging', 'Test', 'GPU', 'Compute', 'Storage', 'Network', 'Critical', 'Customer', 'Maintenance'];

function useSaveAsset(assetId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Record<string, unknown>) => apiPatch(`/assets/${assetId}`, patch),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['asset', assetId] });
      qc.invalidateQueries({ queryKey: ['assets'] });
      toast.success('Saved');
    },
  });
}

const inputCls = 'w-full rounded-md border border-border bg-background px-2 py-1 text-sm text-foreground focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';
const iconBtn = 'rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50';

function EditButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button type="button" onClick={onClick} className={`${iconBtn} opacity-60 hover:opacity-100`} aria-label={label} title={label}>
      <Pencil className="h-3.5 w-3.5" />
    </button>
  );
}

function SaveCancel({ saving, onCancel }: { saving: boolean; onCancel: () => void }) {
  return (
    <div className="flex shrink-0 items-center">
      <button type="submit" disabled={saving} className={iconBtn} aria-label="Save" title="Save">
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4 text-emerald-500" />}
      </button>
      <button type="button" onClick={onCancel} className={iconBtn} aria-label="Cancel" title="Cancel">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

/** IPv4/IPv6 address or DNS host name (the rule the API applies). */
export function isHostOrIp(v: string): boolean {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(v)) return v.split('.').every((o) => Number(o) <= 255);
  if (v.includes(':')) return /^[0-9a-fA-F:.]+$/.test(v);
  if (/^[\d.]+$/.test(v)) return false;
  return v.length <= 253 && v.split('.').every((l) => /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(l));
}

/** Any text field of a server, edited in place (hostname, addresses, vendor, model, serial, ...). */
export function EditableField({
  assetId,
  field,
  value,
  label,
  placeholder,
  maxLength = 100,
  mono = false,
  required = false,
  validate,
  inputType = 'text',
  display,
}: {
  assetId: string;
  field: string;
  value?: string | null;
  label: string;
  placeholder?: string;
  maxLength?: number;
  mono?: boolean;
  required?: boolean;
  validate?: (v: string) => string | null;
  inputType?: 'text' | 'date' | 'number';
  /** How the saved value is shown (e.g. a date with warranty status) */
  display?: React.ReactNode;
}) {
  const save = useSaveAsset(assetId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? '');
  const trimmed = draft.trim();
  const error = required && !trimmed ? `${label} is required` : trimmed && validate ? validate(trimmed) : null;

  if (!editing) {
    return (
      <div className="flex items-center gap-1.5">
        <span className={mono ? 'font-mono text-[13px]' : undefined}>{display ?? (value || '—')}</span>
        <EditButton label={`Edit ${label.toLowerCase()}`} onClick={() => { setDraft(value ?? ''); setEditing(true); }} />
      </div>
    );
  }
  return (
    <form
      className="space-y-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (error) return;
        if (trimmed === (value ?? '')) return setEditing(false);
        const payload = inputType === 'number' ? (trimmed ? Number(trimmed) : null) : inputType === 'date' ? trimmed || null : trimmed;
        save.mutate({ [field]: payload }, { onSuccess: () => setEditing(false) });
      }}
    >
      <div className="flex items-center gap-1">
        <input
          id={`asset-${field}`}
          autoFocus
          type={inputType}
          value={draft}
          maxLength={maxLength}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}
          placeholder={placeholder}
          aria-label={label}
          className={`${inputCls}${mono ? ' font-mono' : ''}`}
        />
        <SaveCancel saving={save.isPending} onCancel={() => setEditing(false)} />
      </div>
      {error && <p className="text-xs text-red-500">{error}</p>}
    </form>
  );
}

export const addressCheck = (v: string) => (isHostOrIp(v) ? null : 'Enter only the IP or host name, e.g. 10.12.14.4');

const TYPE_OPTIONS = [
  ['SERVER', 'Server'],
  ['ILO', 'HPE iLO'],
  ['IDRAC', 'Dell iDRAC'],
  ['BMC', 'BMC (IPMI)'],
  ['OPENBMC', 'OpenBMC'],
  ['STORAGE', 'Storage'],
  ['SWITCH', 'Switch'],
  ['PDU', 'PDU'],
  ['UPS', 'UPS'],
  ['BLADE_CHASSIS', 'Blade chassis'],
  ['VMWARE_HOST', 'VMware host'],
  ['PROXMOX_NODE', 'Proxmox node'],
] as const;

/** Server type, changed with a select (saves immediately). */
export function TypeField({ assetId, value, children }: { assetId: string; value: string; children: React.ReactNode }) {
  const save = useSaveAsset(assetId);
  const [editing, setEditing] = useState(false);
  if (!editing) {
    return (
      <div className="flex items-center gap-1.5">
        {children}
        <EditButton label="Edit type" onClick={() => setEditing(true)} />
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1">
      <select
        id="asset-type"
        autoFocus
        defaultValue={value}
        disabled={save.isPending}
        onChange={(e) => save.mutate({ type: e.target.value }, { onSuccess: () => setEditing(false) })}
        className={inputCls}
        aria-label="Type"
      >
        {TYPE_OPTIONS.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      <button type="button" onClick={() => setEditing(false)} className={iconBtn} aria-label="Cancel">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

/** A warranty end date with how long is left (red when expired, amber within 90 days). */
export function WarrantyText({ date }: { date: string }) {
  const end = new Date(date);
  const days = Math.ceil((end.getTime() - Date.now()) / 86_400_000);
  const label = days < 0 ? `expired ${-days} days ago` : days <= 90 ? `${days} days left` : days <= 365 ? `${Math.round(days / 30)} months left` : `${(days / 365).toFixed(1)} years left`;
  const color = days < 0 ? 'text-red-600 dark:text-red-400' : days <= 90 ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground';
  return (
    <span>
      {date.slice(0, 10)} <span className={`text-xs ${color}`}>({label})</span>
    </span>
  );
}

/** Datacenter / site name, edited in place. */
export function DatacenterField({ assetId, value }: { assetId: string; value?: string | null }) {
  const save = useSaveAsset(assetId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? '');

  if (!editing) {
    return (
      <div className="flex items-center gap-1.5">
        <span>{value || '—'}</span>
        <EditButton label="Edit datacenter" onClick={() => { setDraft(value ?? ''); setEditing(true); }} />
      </div>
    );
  }
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ datacenter: draft.trim() }, { onSuccess: () => setEditing(false) });
      }}
    >
      <input id="asset-datacenter" autoFocus value={draft} maxLength={60} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setEditing(false)} placeholder="e.g. Yotta NM1, WDC-80" className={inputCls} />
      <SaveCancel saving={save.isPending} onCancel={() => setEditing(false)} />
    </form>
  );
}

/** Rack name plus U position, e.g. "B-14 · U18". */
export function RackField({ assetId, rack, rackUnit }: { assetId: string; rack?: string | null; rackUnit?: string | number | null }) {
  const save = useSaveAsset(assetId);
  const [editing, setEditing] = useState(false);
  const [draftRack, setDraftRack] = useState(rack ?? '');
  const [draftUnit, setDraftUnit] = useState(rackUnit != null ? String(rackUnit) : '');
  const unitOk = /^(U?\s*\d{1,2}(\s*-\s*\d{1,2})?)?$/i.test(draftUnit.trim());
  const shown = [rack, rackUnit ? `U${rackUnit}` : null].filter(Boolean).join(' · ');

  if (!editing) {
    return (
      <div className="flex items-center gap-1.5">
        <span>{shown || '—'}</span>
        {!rack && rackUnit ? <span className="text-xs text-amber-600 dark:text-amber-400">rack name not set</span> : null}
        <EditButton
          label="Edit rack"
          onClick={() => {
            setDraftRack(rack ?? '');
            setDraftUnit(rackUnit != null ? String(rackUnit) : '');
            setEditing(true);
          }}
        />
      </div>
    );
  }
  return (
    <form
      className="space-y-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (!unitOk) return;
        save.mutate({ rack: draftRack.trim(), rackUnit: draftUnit.trim().replace(/^U\s*/i, '').replace(/\s+/g, '') }, { onSuccess: () => setEditing(false) });
      }}
    >
      <div className="flex min-w-0 items-end gap-2">
        <label htmlFor="asset-rack" className="min-w-0 flex-1 space-y-0.5">
          <span className="block text-[11px] text-muted-foreground">Rack name</span>
          <input id="asset-rack" autoFocus value={draftRack} maxLength={40} onChange={(e) => setDraftRack(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setEditing(false)} placeholder="e.g. B-14" className={inputCls} />
        </label>
        <label htmlFor="asset-rack-unit" className="w-24 shrink-0 space-y-0.5">
          <span className="block text-[11px] text-muted-foreground">U position</span>
          <input id="asset-rack-unit" value={draftUnit} maxLength={8} onChange={(e) => setDraftUnit(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setEditing(false)} placeholder="e.g. 18-19" className={inputCls} />
        </label>
        <SaveCancel saving={save.isPending} onCancel={() => setEditing(false)} />
      </div>
      {!unitOk && <p className="text-xs text-red-500">U position like 18 or 18-19</p>}
      {unitOk && !draftRack.trim() && draftUnit.trim() && <p className="text-xs text-amber-600 dark:text-amber-400">Also enter the rack name, otherwise this server is not counted in rack utilization.</p>}
    </form>
  );
}

/** Free labels for grouping and filtering servers (environment, role, customer, ...). */
export function TagsField({ assetId, tags }: { assetId: string; tags?: string[] | null }) {
  const save = useSaveAsset(assetId);
  const current = tags ?? [];
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');

  const update = (next: string[]) => save.mutate({ tags: next });
  const add = (raw: string) => {
    const parts = raw.split(',').map((t) => t.trim()).filter(Boolean);
    const next = [...current];
    for (const t of parts) if (t.length <= 32 && !next.some((o) => o.toLowerCase() === t.toLowerCase())) next.push(t);
    if (next.length > 20) return toast.error('A server can have up to 20 tags');
    if (next.length !== current.length) update(next);
    setDraft('');
  };
  const suggestions = SUGGESTED_TAGS.filter((s) => !current.some((t) => t.toLowerCase() === s.toLowerCase())).slice(0, 6);

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {current.length === 0 && !adding && <span>—</span>}
        {current.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
            {t}
            <button type="button" disabled={save.isPending} onClick={() => update(current.filter((x) => x !== t))} className="rounded-full hover:text-red-500" aria-label={`Remove tag ${t}`}>
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        {!adding && (
          <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-0.5 rounded-full border border-dashed border-border px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground" aria-label="Add tag">
            <Plus className="h-3 w-3" /> Tag
          </button>
        )}
        {save.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
      </div>
      {adding && (
        <div className="space-y-1.5">
          <form
            className="flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              add(draft);
            }}
          >
            <input
              id="asset-tag"
              autoFocus
              value={draft}
              maxLength={60}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && (setAdding(false), setDraft(''))}
              placeholder="Type a tag, Enter to add"
              className={inputCls}
            />
            <SaveCancel saving={save.isPending} onCancel={() => { setAdding(false); setDraft(''); }} />
          </form>
          {suggestions.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {suggestions.map((s) => (
                <button key={s} type="button" onClick={() => add(s)} className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground hover:border-primary hover:text-primary">
                  + {s}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The customer who rents this server (customer portal, SLA reports, billing panel). */
export function CustomerField({ assetId, customerId }: { assetId: string; customerId?: string | null }) {
  const save = useSaveAsset(assetId);
  const { data: customers, error } = useQuery({
    queryKey: ['customers'],
    queryFn: () => apiGet<Array<{ id: string; name: string }>>('/customers'),
    retry: false,
  });
  if (error) return <span>{customerId ? 'Assigned' : '—'}</span>;
  return (
    <select
      id="asset-customer"
      value={customerId ?? ''}
      disabled={save.isPending || !customers}
      onChange={(e) => save.mutate({ customerId: e.target.value || null })}
      className={`${inputCls} max-w-xs`}
      aria-label="Customer"
    >
      <option value="">No customer</option>
      {customers?.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}
