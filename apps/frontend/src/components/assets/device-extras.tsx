'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, LayoutGrid, Loader2, Pencil, Plus, X } from 'lucide-react';
import { apiGet, apiPatch, apiPut } from '@/lib/api';
import { cn } from '@/lib/utils';
import { errText, inputCls } from '@/components/locations/locations-shared';

interface CustomField {
  id: string;
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'select' | 'url';
  options: string[];
  appliesTo: string[];
}

/** Which blade chassis a server sits in, and its bay. */
export function ChassisField({ assetId, parent, slot }: { assetId: string; parent?: { id: string; hostname: string | null } | null; slot?: string | null }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ parentId: parent?.id ?? '', slot: slot ?? '' });
  const { data: chassis } = useQuery({
    queryKey: ['chassis-list'],
    queryFn: () => apiGet<{ items: Array<{ id: string; hostname: string }> }>('/assets', { category: 'blades', limit: 100 }),
    enabled: editing,
  });
  const save = useMutation({
    mutationFn: () => apiPatch(`/assets/${assetId}`, { parentId: draft.parentId || null, slot: draft.parentId ? draft.slot.trim() || null : null }),
    onSuccess: () => {
      toast.success('Saved');
      qc.invalidateQueries({ queryKey: ['asset', assetId] });
      if (parent?.id) qc.invalidateQueries({ queryKey: ['asset', parent.id] });
      setEditing(false);
    },
    onError: (e) => toast.error(errText(e)),
  });
  if (!editing)
    return (
      <span className="group inline-flex items-center gap-2">
        {parent ? (
          <Link href={`/assets/${parent.id}`} className="hover:text-primary">
            {parent.hostname}
            {slot ? ` · bay ${slot}` : ''}
          </Link>
        ) : (
          <span className="text-muted-foreground">Not a blade</span>
        )}
        <button type="button" onClick={() => setEditing(true)} aria-label="Edit chassis" className="rounded p-0.5 text-muted-foreground opacity-0 hover:text-foreground group-hover:opacity-100">
          <Pencil className="h-3.5 w-3.5" />
        </button>
      </span>
    );
  return (
    <span className="flex flex-wrap items-center gap-2">
      <select id="asset-chassis" aria-label="Blade chassis" value={draft.parentId} onChange={(e) => setDraft({ ...draft, parentId: e.target.value })} className={cn(inputCls, 'w-auto py-1')}>
        <option value="">Not a blade</option>
        {(chassis?.items ?? []).filter((c) => c.id !== assetId).map((c) => (
          <option key={c.id} value={c.id}>
            {c.hostname}
          </option>
        ))}
      </select>
      {draft.parentId && <input id="asset-bay" aria-label="Bay" value={draft.slot} onChange={(e) => setDraft({ ...draft, slot: e.target.value })} placeholder="Bay" maxLength={10} className={cn(inputCls, 'w-20 py-1')} />}
      <button type="button" onClick={() => save.mutate()} disabled={save.isPending} aria-label="Save" className="rounded p-1 text-emerald-400 hover:bg-muted">
        {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
      </button>
      <button type="button" onClick={() => setEditing(false)} aria-label="Cancel" className="rounded p-1 text-muted-foreground hover:bg-muted">
        <X className="h-4 w-4" />
      </button>
    </span>
  );
}

/** A blade chassis's bays with the blades in them. */
export function BladesPanel({ chassis }: { chassis: { id: string; vendor?: string | null; model?: string | null; children?: Array<{ id: string; hostname: string | null; status: string; slot: string | null; vendor: string | null; model: string | null }> } }) {
  const { data: catalog } = useQuery({ queryKey: ['catalog-models'], queryFn: () => apiGet<{ models: Array<{ vendor: string; model: string; bladeSlots: number | null }> }>('/catalog/models') });
  const blades = chassis.children ?? [];
  const known = catalog?.models.find((m) => m.vendor.toLowerCase() === (chassis.vendor ?? '').toLowerCase() && m.model.toLowerCase() === (chassis.model ?? '').toLowerCase())?.bladeSlots;
  const bays = Math.max(known ?? 0, ...blades.map((b) => Number(b.slot) || 0), blades.length, 1);
  const bySlot = new Map(blades.filter((b) => b.slot).map((b) => [String(b.slot), b]));
  const unplaced = blades.filter((b) => !b.slot || !/^\d+$/.test(b.slot));
  const DOT: Record<string, string> = { ONLINE: 'bg-emerald-500', OFFLINE: 'bg-slate-500', CRITICAL: 'bg-red-500', DEGRADED: 'bg-amber-500' };
  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold">
        <LayoutGrid className="h-4 w-4 text-violet-400" /> Blades ({blades.length}
        {known ? ` of ${known} bays` : ''})
      </h2>
      <p className="mb-4 text-xs text-muted-foreground">Put a server in this chassis from its own page (Overview → Chassis). {known ? '' : 'Set the number of bays for this model in Catalog → Models.'}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        {Array.from({ length: bays }, (_, i) => String(i + 1)).map((bay) => {
          const b = bySlot.get(bay);
          return b ? (
            <Link key={bay} href={`/assets/${b.id}`} className="rounded-lg border border-border bg-background/50 p-2 text-xs hover:border-primary/50">
              <span className="text-[10px] text-muted-foreground">Bay {bay}</span>
              <span className="mt-1 flex items-center gap-1.5 font-medium">
                <span className={cn('h-2 w-2 shrink-0 rounded-full', DOT[b.status] ?? 'bg-slate-500')} />
                <span className="truncate">{b.hostname}</span>
              </span>
            </Link>
          ) : (
            <div key={bay} className="rounded-lg border border-dashed border-border p-2 text-xs text-muted-foreground">
              <span className="text-[10px]">Bay {bay}</span>
              <span className="mt-1 flex items-center gap-1">
                <Plus className="h-3 w-3" /> empty
              </span>
            </div>
          );
        })}
      </div>
      {unplaced.length > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">
          No bay set: {unplaced.map((b) => b.hostname).join(', ')}
        </p>
      )}
    </div>
  );
}

/** The organization's extra fields for this device, editable in place. */
export function CustomFieldsPanel({ assetId, assetType, values }: { assetId: string; assetType: string; values: Record<string, unknown> | null | undefined }) {
  const qc = useQueryClient();
  const { data: defs } = useQuery({ queryKey: ['custom-fields'], queryFn: () => apiGet<CustomField[]>('/catalog/fields') });
  const fields = (defs ?? []).filter((f) => !f.appliesTo.length || f.appliesTo.includes(assetType));
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const save = useMutation({
    mutationFn: () => apiPut(`/catalog/assets/${assetId}/fields`, { values: draft }),
    onSuccess: () => {
      toast.success('Saved');
      qc.invalidateQueries({ queryKey: ['asset', assetId] });
      setDraft(null);
    },
    onError: (e) => toast.error(errText(e)),
  });
  if (!fields.length) return null;
  const v = values ?? {};
  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-foreground">More details</h2>
        {draft ? (
          <div className="flex gap-2">
            <button onClick={() => setDraft(null)} className="rounded-lg border border-border px-3 py-1 text-xs">
              Cancel
            </button>
            <button onClick={() => save.mutate()} disabled={save.isPending} className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground">
              {save.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save
            </button>
          </div>
        ) : (
          <button onClick={() => setDraft(Object.fromEntries(fields.map((f) => [f.key, v[f.key] == null ? '' : String(v[f.key])])))} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1 text-xs hover:bg-muted">
            <Pencil className="h-3.5 w-3.5" /> Edit
          </button>
        )}
      </div>
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {fields.map((f) => (
          <div key={f.id} className="rounded-lg bg-muted/40 px-3 py-2.5">
            <dt className="text-xs font-medium text-muted-foreground">
              <label htmlFor={`cf-${f.key}`}>{f.label}</label>
            </dt>
            <dd className="mt-0.5 text-sm">
              {draft ? (
                f.type === 'select' ? (
                  <select id={`cf-${f.key}`} value={draft[f.key] ?? ''} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} className={cn(inputCls, 'py-1')}>
                    <option value="">—</option>
                    {f.options.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={`cf-${f.key}`}
                    type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : f.type === 'url' ? 'url' : 'text'}
                    value={draft[f.key] ?? ''}
                    onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
                    className={cn(inputCls, 'py-1')}
                    maxLength={500}
                  />
                )
              ) : v[f.key] == null || v[f.key] === '' ? (
                <span className="text-muted-foreground">—</span>
              ) : f.type === 'url' ? (
                <a href={String(v[f.key])} target="_blank" rel="noopener noreferrer" className="break-all text-primary hover:underline">
                  {String(v[f.key])}
                </a>
              ) : (
                String(v[f.key])
              )}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
