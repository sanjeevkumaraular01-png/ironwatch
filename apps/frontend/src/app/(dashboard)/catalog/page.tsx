'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BookOpen, Loader2, Pencil, Plus, Tag, Trash2, Wand2 } from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import { cn } from '@/lib/utils';
import { errText, Field, inputCls, Modal, useIsAdmin } from '@/components/locations/locations-shared';
import { assetTypeLabel } from '@/components/assets/asset-type-icon';
import type { AssetType } from '@/hooks/use-assets';

interface ModelRow {
  id: string;
  vendor: string;
  model: string;
  type: AssetType;
  heightU: number | null;
  powerWatts: number | null;
  bladeSlots: number | null;
  networkPorts: number | null;
  notes: string | null;
  devices: number;
  withoutHeight: number;
}
interface FieldRow {
  id: string;
  key: string;
  label: string;
  type: string;
  options: string[];
  appliesTo: AssetType[];
}

const TYPES: AssetType[] = ['SERVER', 'BLADE_CHASSIS', 'SWITCH', 'PDU', 'UPS', 'STORAGE'];
const TABS = [
  ['models', 'Models'],
  ['fields', 'Custom fields'],
  ['tags', 'Tags'],
] as const;

export default function CatalogPage() {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('models');
  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <BookOpen className="h-6 w-6 text-primary" /> Catalog
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">Hardware models with their height, power and bays; extra fields you keep on devices; and the tags in use.</p>
      </div>
      <div className="flex gap-1 rounded-lg border border-border bg-card p-1" role="tablist" aria-label="Catalog">
        {TABS.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('rounded-md px-3 py-1.5 text-sm', tab === k ? 'bg-primary/15 font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'models' && <Models />}
      {tab === 'fields' && <Fields />}
      {tab === 'tags' && <Tags />}
    </div>
  );
}

function Models() {
  const qc = useQueryClient();
  const admin = useIsAdmin();
  const [form, setForm] = useState<Partial<ModelRow> | null>(null);
  const { data, isLoading } = useQuery({ queryKey: ['catalog-models'], queryFn: () => apiGet<{ models: ModelRow[]; uncatalogued: Array<{ vendor: string; model: string; devices: number }> }>('/catalog/models') });
  const apply = useMutation({
    mutationFn: (id: string) => apiPost<{ updated: number }>(`/catalog/models/${id}/apply-height`),
    onSuccess: (r) => {
      toast.success(`Height written on ${r.updated} device${r.updated === 1 ? '' : 's'}`);
      qc.invalidateQueries({ queryKey: ['catalog-models'] });
    },
    onError: (e) => toast.error(errText(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiDelete(`/catalog/models/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['catalog-models'] }),
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <div className="space-y-4">
      {admin && (
        <button onClick={() => setForm({ type: 'SERVER' })} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">
          <Plus className="h-4 w-4" /> Add model
        </button>
      )}
      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-5 py-3 font-medium">Model</th>
                <th className="px-3 py-3 font-medium">Type</th>
                <th className="px-3 py-3 text-right font-medium">Height</th>
                <th className="px-3 py-3 text-right font-medium">Power</th>
                <th className="px-3 py-3 text-right font-medium">Bays / ports</th>
                <th className="px-3 py-3 text-right font-medium">Devices</th>
                <th className="w-28" />
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-5 py-6 text-muted-foreground">
                    <Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading…
                  </td>
                </tr>
              ) : !data?.models.length ? (
                <tr>
                  <td colSpan={7} className="px-5 py-6 text-center text-muted-foreground">No models yet.</td>
                </tr>
              ) : (
                data.models.map((m) => (
                  <tr key={m.id} className="border-b border-border/60 last:border-0">
                    <td className="px-5 py-3">
                      <span className="font-medium">{m.vendor}</span> {m.model}
                      {m.notes && <span className="block text-xs text-muted-foreground">{m.notes}</span>}
                    </td>
                    <td className="px-3 py-3 text-muted-foreground">{assetTypeLabel(m.type)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{m.heightU ? `${m.heightU}U` : '—'}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{m.powerWatts ? `${m.powerWatts} W` : '—'}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{[m.bladeSlots && `${m.bladeSlots} bays`, m.networkPorts && `${m.networkPorts} ports`].filter(Boolean).join(' · ') || '—'}</td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {m.devices}
                      {m.withoutHeight > 0 && m.heightU && admin && (
                        <button onClick={() => apply.mutate(m.id)} className="ml-2 inline-flex items-center gap-1 text-xs text-primary hover:underline" title="Write this height on devices that have none">
                          <Wand2 className="h-3 w-3" /> set on {m.withoutHeight}
                        </button>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right">
                      {admin && (
                        <span className="inline-flex gap-1">
                          <button onClick={() => setForm(m)} className="rounded p-1 text-muted-foreground hover:text-foreground" aria-label={`Edit ${m.model}`}>
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button onClick={() => confirm(`Remove ${m.vendor} ${m.model} from the catalog? Devices are not changed.`) && remove.mutate(m.id)} className="rounded p-1 text-muted-foreground hover:text-red-400" aria-label={`Remove ${m.model}`}>
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
      {!!data?.uncatalogued.length && (
        <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="text-sm font-semibold">Models on your devices, not in the catalog</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Add them with their height so rack space is counted right even where a server has no height set.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {data.uncatalogued.map((u) => (
              <button
                key={`${u.vendor}|${u.model}`}
                disabled={!admin}
                onClick={() => setForm({ vendor: u.vendor, model: u.model, type: 'SERVER' })}
                className="rounded-lg border border-border px-2.5 py-1 text-xs hover:border-primary/50 disabled:cursor-default"
              >
                {admin && '+ '}
                {[u.vendor, u.model].filter(Boolean).join(' ')} <span className="text-muted-foreground">({u.devices})</span>
              </button>
            ))}
          </div>
        </section>
      )}
      {form && <ModelForm initial={form} onClose={() => setForm(null)} />}
    </div>
  );
}

function ModelForm({ initial, onClose }: { initial: Partial<ModelRow>; onClose: () => void }) {
  const qc = useQueryClient();
  const editing = !!initial.id;
  const [f, setF] = useState({
    vendor: initial.vendor ?? '',
    model: initial.model ?? '',
    type: initial.type ?? 'SERVER',
    heightU: initial.heightU?.toString() ?? '',
    powerWatts: initial.powerWatts?.toString() ?? '',
    bladeSlots: initial.bladeSlots?.toString() ?? '',
    networkPorts: initial.networkPorts?.toString() ?? '',
    notes: initial.notes ?? '',
  });
  const num = (v: string) => (v ? Number(v) : null);
  const save = useMutation({
    mutationFn: () => {
      const body = { vendor: f.vendor.trim(), model: f.model.trim(), type: f.type, heightU: num(f.heightU), powerWatts: num(f.powerWatts), bladeSlots: num(f.bladeSlots), networkPorts: num(f.networkPorts), notes: f.notes };
      return editing ? apiPatch(`/catalog/models/${initial.id}`, body) : apiPost('/catalog/models', body);
    },
    onSuccess: () => {
      toast.success('Model saved');
      qc.invalidateQueries({ queryKey: ['catalog-models'] });
      onClose();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={editing ? 'Edit model' : 'Add model'}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field id="m-vendor" label="Vendor">
            <input id="m-vendor" value={f.vendor} onChange={set('vendor')} className={inputCls} placeholder="Dell" />
          </Field>
          <Field id="m-model" label="Model" hint="As the BMC reports it">
            <input id="m-model" value={f.model} onChange={set('model')} className={inputCls} placeholder="PowerEdge R620" />
          </Field>
          <Field id="m-type" label="Type">
            <select id="m-type" value={f.type} onChange={set('type')} className={inputCls}>
              {TYPES.map((t) => (
                <option key={t} value={t}>
                  {assetTypeLabel(t)}
                </option>
              ))}
            </select>
          </Field>
          <Field id="m-height" label="Height (U)">
            <input id="m-height" type="number" min={1} max={60} value={f.heightU} onChange={set('heightU')} className={inputCls} />
          </Field>
          <Field id="m-power" label="Typical power (W)">
            <input id="m-power" type="number" min={0} value={f.powerWatts} onChange={set('powerWatts')} className={inputCls} />
          </Field>
          {f.type === 'BLADE_CHASSIS' ? (
            <Field id="m-bays" label="Blade bays">
              <input id="m-bays" type="number" min={1} max={64} value={f.bladeSlots} onChange={set('bladeSlots')} className={inputCls} />
            </Field>
          ) : (
            <Field id="m-ports" label="Network ports">
              <input id="m-ports" type="number" min={0} max={1024} value={f.networkPorts} onChange={set('networkPorts')} className={inputCls} />
            </Field>
          )}
        </div>
        <Field id="m-notes" label="Notes (optional)">
          <input id="m-notes" value={f.notes} onChange={set('notes')} className={inputCls} />
        </Field>
        <button type="submit" disabled={!f.vendor.trim() || !f.model.trim() || save.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Save
        </button>
      </form>
    </Modal>
  );
}

function Fields() {
  const qc = useQueryClient();
  const admin = useIsAdmin();
  const [adding, setAdding] = useState(false);
  const { data, isLoading } = useQuery({ queryKey: ['custom-fields'], queryFn: () => apiGet<FieldRow[]>('/catalog/fields') });
  const remove = useMutation({
    mutationFn: (id: string) => apiDelete(`/catalog/fields/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['custom-fields'] }),
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <div className="space-y-4">
      {admin && (
        <button onClick={() => setAdding(true)} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">
          <Plus className="h-4 w-4" /> Add field
        </button>
      )}
      <section className="rounded-xl border border-border bg-card">
        {isLoading ? (
          <p className="p-5 text-sm text-muted-foreground">Loading…</p>
        ) : !data?.length ? (
          <p className="p-5 text-sm text-muted-foreground">No custom fields yet. Add fields such as “Contract number”, “Rack owner” or “OS” and fill them on each device&apos;s page.</p>
        ) : (
          <ul className="divide-y divide-border/60">
            {data.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                <span className="font-medium">{f.label}</span>
                <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{f.type === 'select' ? `list: ${f.options.join(', ')}` : f.type}</span>
                <span className="text-xs text-muted-foreground">{f.appliesTo.length ? f.appliesTo.map((t) => assetTypeLabel(t)).join(', ') : 'all devices'}</span>
                {admin && (
                  <button onClick={() => confirm(`Remove the field “${f.label}”? Values already saved stay in the data but are no longer shown.`) && remove.mutate(f.id)} className="ml-auto rounded p-1 text-muted-foreground hover:text-red-400" aria-label={`Remove ${f.label}`}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      {adding && <FieldForm onClose={() => setAdding(false)} />}
    </div>
  );
}

function FieldForm({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ label: '', type: 'text', options: '', appliesTo: [] as AssetType[] });
  const save = useMutation({
    mutationFn: () => apiPost('/catalog/fields', { label: f.label.trim(), type: f.type, options: f.type === 'select' ? f.options.split(',').map((o) => o.trim()).filter(Boolean) : [], appliesTo: f.appliesTo }),
    onSuccess: () => {
      toast.success('Field added');
      qc.invalidateQueries({ queryKey: ['custom-fields'] });
      onClose();
    },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Add field">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field id="cf-label" label="Name">
          <input id="cf-label" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} className={inputCls} placeholder="Contract number" maxLength={60} />
        </Field>
        <Field id="cf-type" label="Kind">
          <select id="cf-type" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} className={inputCls}>
            <option value="text">Text</option>
            <option value="number">Number</option>
            <option value="date">Date</option>
            <option value="select">Choice from a list</option>
            <option value="url">Link</option>
          </select>
        </Field>
        {f.type === 'select' && (
          <Field id="cf-options" label="Choices" hint="Separate with commas">
            <input id="cf-options" value={f.options} onChange={(e) => setF({ ...f, options: e.target.value })} className={inputCls} placeholder="Ubuntu, Windows, Proxmox" />
          </Field>
        )}
        <fieldset className="space-y-1.5 text-sm">
          <legend className="mb-1 text-muted-foreground">Show on (none ticked = all devices)</legend>
          <div className="flex flex-wrap gap-3">
            {TYPES.map((t) => (
              <label key={t} htmlFor={`cf-on-${t}`} className="inline-flex items-center gap-1.5">
                <input id={`cf-on-${t}`} type="checkbox" checked={f.appliesTo.includes(t)} onChange={(e) => setF({ ...f, appliesTo: e.target.checked ? [...f.appliesTo, t] : f.appliesTo.filter((x) => x !== t) })} />
                {assetTypeLabel(t)}
              </label>
            ))}
          </div>
        </fieldset>
        <button type="submit" disabled={!f.label.trim() || save.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
          {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Add field
        </button>
      </form>
    </Modal>
  );
}

function Tags() {
  const qc = useQueryClient();
  const admin = useIsAdmin();
  const { data, isLoading } = useQuery({ queryKey: ['tags'], queryFn: () => apiGet<Array<{ tag: string; devices: number }>>('/catalog/tags') });
  const rename = useMutation({
    mutationFn: ({ from, to }: { from: string; to: string }) => apiPost<{ updated: number }>(`/catalog/tags/${encodeURIComponent(from)}/rename`, { to }),
    onSuccess: (r) => {
      toast.success(`Renamed on ${r.updated} device${r.updated === 1 ? '' : 's'}`);
      qc.invalidateQueries({ queryKey: ['tags'] });
    },
    onError: (e) => toast.error(errText(e)),
  });
  const remove = useMutation({
    mutationFn: (tag: string) => apiDelete<{ updated: number }>(`/catalog/tags/${encodeURIComponent(tag)}`),
    onSuccess: (r) => {
      toast.success(`Removed from ${r.updated} device${r.updated === 1 ? '' : 's'}`);
      qc.invalidateQueries({ queryKey: ['tags'] });
    },
    onError: (e) => toast.error(errText(e)),
  });
  return (
    <section className="rounded-xl border border-border bg-card">
      {isLoading ? (
        <p className="p-5 text-sm text-muted-foreground">Loading…</p>
      ) : !data?.length ? (
        <p className="p-5 text-sm text-muted-foreground">No tags yet. Add tags on a device&apos;s page or in bulk from the Assets list.</p>
      ) : (
        <ul className="divide-y divide-border/60">
          {data.map((t) => (
            <li key={t.tag} className="flex items-center gap-3 px-5 py-2.5 text-sm">
              <Tag className="h-3.5 w-3.5 text-primary" />
              <Link href={`/assets?search=${encodeURIComponent(t.tag)}`} className="font-medium hover:text-primary">
                {t.tag}
              </Link>
              <span className="text-xs text-muted-foreground">
                {t.devices} device{t.devices === 1 ? '' : 's'}
              </span>
              {admin && (
                <span className="ml-auto inline-flex gap-1">
                  <button
                    onClick={() => {
                      const to = prompt(`Rename “${t.tag}” to (an existing tag name merges them):`, t.tag);
                      if (to && to.trim() && to.trim() !== t.tag) rename.mutate({ from: t.tag, to: to.trim() });
                    }}
                    className="rounded p-1 text-muted-foreground hover:text-foreground"
                    aria-label={`Rename ${t.tag}`}
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button onClick={() => confirm(`Remove the tag “${t.tag}” from ${t.devices} device(s)?`) && remove.mutate(t.tag)} className="rounded p-1 text-muted-foreground hover:text-red-400" aria-label={`Remove ${t.tag}`}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
