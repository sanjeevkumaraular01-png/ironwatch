'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Loader2, Pencil, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiPatch } from '@/lib/api';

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
  const unitOk = /^(U?\s*\d{1,2}(-\d{1,2})?)?$/i.test(draftUnit.trim());

  if (!editing) {
    return (
      <div className="flex items-center gap-1.5">
        <span>{rack ? `${rack}${rackUnit ? ` · U${rackUnit}` : ''}` : '—'}</span>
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
        save.mutate({ rack: draftRack.trim(), rackUnit: draftUnit.trim().replace(/^U\s*/i, '') }, { onSuccess: () => setEditing(false) });
      }}
    >
      <div className="flex items-center gap-1">
        <input id="asset-rack" autoFocus value={draftRack} maxLength={40} onChange={(e) => setDraftRack(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setEditing(false)} placeholder="Rack, e.g. B-14" aria-label="Rack" className={inputCls} />
        <input id="asset-rack-unit" value={draftUnit} maxLength={8} onChange={(e) => setDraftUnit(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setEditing(false)} placeholder="U, e.g. 18" aria-label="U position" className={`${inputCls} w-20 shrink-0`} />
        <SaveCancel saving={save.isPending} onCancel={() => setEditing(false)} />
      </div>
      {!unitOk && <p className="text-xs text-red-500">U position like 18 or 18-19</p>}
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
