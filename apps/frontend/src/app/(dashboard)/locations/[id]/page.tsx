'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, ArrowLeft, Loader2, Pencil, Plus, Server, Trash2, Zap } from 'lucide-react';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import { cn } from '@/lib/utils';
import { errText, Field, inputCls, kw, Modal, RackRow, UpDown, UsageBar, useIsAdmin } from '@/components/locations/locations-shared';
import { LocationForm } from '@/components/locations/location-form';
import { Elevation, RackElevation } from '@/components/locations/rack-elevation';
import type { Scene } from '@/components/locations/datacenter-3d';
import dynamic from 'next/dynamic';

// three.js loads only when someone opens the 3D view
const Datacenter3D = dynamic(() => import('@/components/locations/datacenter-3d').then((m) => m.Datacenter3D), {
  ssr: false,
  loading: () => <div className="holo-panel flex h-[560px] items-center justify-center text-sm text-muted-foreground">Building the 3D room…</div>,
});

interface LocationDetail {
  id: string;
  name: string;
  code: string | null;
  city: string | null;
  country: string | null;
  address: string | null;
  provider: string | null;
  powerCapacityKw: number | null;
  notes: string | null;
  devices: number;
  up: number;
  down: number;
  powerW: number;
  powerA: number;
  measured: number;
  racks: RackRow[];
  racksOnServersOnly: Array<{ name: string; devices: number }>;
  noRack: Array<{ id: string; hostname: string | null; status: string }>;
}

export default function LocationPage() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const qc = useQueryClient();
  const admin = useIsAdmin();
  const [editing, setEditing] = useState(false);
  const [rackForm, setRackForm] = useState<RackRow | 'new' | null>(null);
  const view = search.get('view') === '3d' ? '3d' : 'racks';
  const { data: scene } = useQuery({ queryKey: ['location-scene', id], queryFn: () => apiGet<Scene>(`/locations/${id}/scene`), enabled: view === '3d', refetchInterval: 60_000 });
  const { data: l, isLoading, isError } = useQuery({ queryKey: ['location', id], queryFn: () => apiGet<LocationDetail>(`/locations/${id}`), refetchInterval: 60_000 });
  const selected = search.get('rack') ?? l?.racks[0]?.id ?? null;
  const { data: elevation, isFetching } = useQuery({
    queryKey: ['rack', id, selected],
    queryFn: () => apiGet<Elevation>(`/locations/${id}/racks/${selected}`),
    enabled: !!selected && !!l?.racks.some((r) => r.id === selected),
  });
  const rooms = useMemo(() => {
    const m = new Map<string, RackRow[]>();
    for (const r of l?.racks ?? []) m.set(r.room ?? '', [...(m.get(r.room ?? '') ?? []), r]);
    return [...m];
  }, [l?.racks]);

  const remove = useMutation({
    mutationFn: () => apiDelete(`/locations/${id}`),
    onSuccess: () => {
      toast.success('Location removed');
      qc.invalidateQueries({ queryKey: ['locations'] });
      router.push('/locations');
    },
    onError: (e) => toast.error(errText(e)),
  });

  if (isLoading) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>;
  if (isError || !l) return <p className="text-sm text-muted-foreground">This location could not be found.</p>;

  const totalU = l.racks.reduce((s, r) => s + r.heightU, 0);
  const usedU = l.racks.reduce((s, r) => s + r.usedU, 0);
  const pct = totalU ? Math.round((usedU / totalU) * 1000) / 10 : null;

  return (
    <div className="space-y-6">
      <Link href="/locations" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Locations
      </Link>

      <section className="rounded-2xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{l.name}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{[l.provider, l.code, l.city, l.country].filter(Boolean).join(' · ') || 'No details yet'}</p>
            {l.address && <p className="mt-1 max-w-xl text-xs text-muted-foreground">{l.address}</p>}
          </div>
          {admin && (
            <div className="flex gap-2">
              <button onClick={() => setEditing(true)} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm hover:bg-muted">
                <Pencil className="h-4 w-4" /> Edit
              </button>
              <button
                onClick={() => confirm(`Remove ${l.name}? This only works when no server is in it.`) && remove.mutate()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-red-400 hover:bg-red-500/10"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Tile label="Rack space" value={pct === null ? '—' : `${pct}%`} sub={`${usedU}/${totalU} U in ${l.racks.length} rack${l.racks.length === 1 ? '' : 's'}`} bar={pct} />
          <Tile label="Power" value={`${l.powerA} A`} sub={`${kw(l.powerW)}${l.powerCapacityKw ? ` of ${l.powerCapacityKw} kW` : ''}`} bar={l.powerCapacityKw ? (l.powerW / (l.powerCapacityKw * 1000)) * 100 : undefined} />
          <Tile label="Devices" value={String(l.devices)} sub={<UpDown up={l.up} down={l.down} />} />
          <Tile label="Measured" value={`${l.measured}/${l.devices}`} sub="servers reporting power" />
        </div>
      </section>

      {(l.racksOnServersOnly.length > 0 || l.noRack.length > 0) && (
        <div className="space-y-1 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm">
          {l.racksOnServersOnly.length > 0 && (
            <p className="flex flex-wrap items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-400" /> Racks named on servers but not set up here:
              {l.racksOnServersOnly.map((r) =>
                admin ? (
                  <button key={r.name} onClick={() => setRackForm({ name: r.name } as RackRow)} className="rounded-md border border-border px-2 py-0.5 text-xs hover:border-primary">
                    + {r.name} ({r.devices})
                  </button>
                ) : (
                  <span key={r.name} className="text-xs">{r.name} ({r.devices})</span>
                ),
              )}
            </p>
          )}
          {l.noRack.length > 0 && <p className="text-muted-foreground">{l.noRack.length} server{l.noRack.length === 1 ? ' has' : 's have'} no rack set: {l.noRack.slice(0, 8).map((a) => a.hostname).join(', ')}{l.noRack.length > 8 ? '…' : ''}</p>}
        </div>
      )}

      <div className="flex gap-1 self-start rounded-lg border border-border bg-card p-1" role="tablist" aria-label="View">
        {(
          [
            ['racks', 'Racks'],
            ['3d', '3D room'],
          ] as const
        ).map(([k, l]) => (
          <button
            key={k}
            role="tab"
            aria-selected={view === k}
            onClick={() => router.replace(k === '3d' ? `/locations/${id}?view=3d` : `/locations/${id}`, { scroll: false })}
            className={cn('rounded-md px-3 py-1.5 text-sm', view === k ? 'bg-primary/15 font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}
          >
            {l}
          </button>
        ))}
      </div>

      {view === '3d' && (scene ? scene.racks.length ? <Datacenter3D scene={scene} className="h-[560px]" /> : <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Add racks to see the room in 3D.</p> : <div className="holo-panel flex h-[560px] items-center justify-center text-sm text-muted-foreground">Loading…</div>)}

      {view === 'racks' && (
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Racks</h2>
          {admin && (
            <button onClick={() => setRackForm('new')} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm hover:bg-muted">
              <Plus className="h-4 w-4" /> Add rack
            </button>
          )}
        </div>
        {!l.racks.length ? (
          <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No racks yet.</p>
        ) : (
          rooms.map(([room, racks]) => (
            <div key={room || 'none'} className="space-y-2">
              {rooms.length > 1 && <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{room || 'No room set'}</h3>}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {racks.map((r) => (
                  <button
                    key={r.id}
                    onClick={() => router.replace(`/locations/${id}?rack=${r.id}`, { scroll: false })}
                    className={cn('rounded-xl border bg-card p-3 text-left transition-colors hover:border-primary/50', selected === r.id ? 'border-primary ring-1 ring-primary/40' : 'border-border')}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-semibold">{r.name}</span>
                      {r.conflicts > 0 && <AlertTriangle className="h-3.5 w-3.5 text-red-400" />}
                    </div>
                    <div className="mt-2 flex justify-between text-[11px] tabular-nums text-muted-foreground">
                      <span>{r.percent}%</span>
                      <span>{r.usedU}/{r.heightU} U</span>
                    </div>
                    <UsageBar percent={r.percent} className="mt-1" />
                    <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1"><Server className="h-3 w-3" /> {r.devices}</span>
                      <span className="inline-flex items-center gap-1 tabular-nums"><Zap className="h-3 w-3 text-amber-400" /> {r.powerA} A</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ))
        )}
      </section>

      )}

      {view === 'racks' && elevation && (
        <section className="rounded-2xl border border-border bg-card p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              Rack {elevation.rack.name} {isFetching && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
            </h2>
            {admin && (
              <button onClick={() => setRackForm(l.racks.find((r) => r.id === elevation.rack.id) ?? null)} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-muted">
                <Pencil className="h-3.5 w-3.5" /> Edit rack
              </button>
            )}
          </div>
          <RackElevation data={elevation} />
        </section>
      )}

      {editing && <LocationForm open={editing} onOpenChange={setEditing} initial={l} />}
      {rackForm && <RackForm locationId={id} initial={rackForm === 'new' ? undefined : rackForm} onClose={() => setRackForm(null)} />}
    </div>
  );
}

function Tile({ label, value, sub, bar }: { label: string; value: string; sub: React.ReactNode; bar?: number | null }) {
  return (
    <div className="rounded-xl border border-border bg-background/40 p-3">
      <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-bold tabular-nums">{value}</p>
      <div className="text-xs text-muted-foreground">{sub}</div>
      {bar !== undefined && <UsageBar percent={bar === null ? null : Math.round(bar * 10) / 10} className="mt-2" />}
    </div>
  );
}

function RackForm({ locationId, initial, onClose }: { locationId: string; initial?: Partial<RackRow>; onClose: () => void }) {
  const qc = useQueryClient();
  const editing = !!initial?.id;
  const [f, setF] = useState({
    name: initial?.name ?? '',
    room: initial?.room ?? '',
    heightU: String(initial?.heightU ?? 42),
    powerCapacityKw: initial?.powerCapacityKw?.toString() ?? '',
    notes: initial?.notes ?? '',
  });
  useEffect(() => setF((x) => ({ ...x, name: initial?.name ?? x.name })), [initial?.name]);
  const done = () => {
    qc.invalidateQueries({ queryKey: ['location', locationId] });
    qc.invalidateQueries({ queryKey: ['rack', locationId] });
    qc.invalidateQueries({ queryKey: ['locations'] });
    onClose();
  };
  const save = useMutation({
    mutationFn: () => {
      const body = { name: f.name.trim(), room: f.room, heightU: Number(f.heightU) || 42, powerCapacityKw: f.powerCapacityKw ? Number(f.powerCapacityKw) : null, notes: f.notes };
      return editing ? apiPatch(`/locations/${locationId}/racks/${initial!.id}`, body) : apiPost(`/locations/${locationId}/racks`, body);
    },
    onSuccess: () => {
      toast.success(editing ? 'Rack saved' : 'Rack added');
      done();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const remove = useMutation({
    mutationFn: () => apiDelete(`/locations/${locationId}/racks/${initial!.id}`),
    onSuccess: () => {
      toast.success('Rack removed');
      done();
    },
    onError: (e) => toast.error(errText(e)),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={editing ? `Rack ${initial!.name}` : 'Add rack'}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (f.name.trim()) save.mutate();
        }}
      >
        <Field id="rack-name" label="Rack name" hint={editing ? 'Renaming also renames it on the servers in it.' : 'As written on servers, e.g. B-14'}>
          <input id="rack-name" value={f.name} onChange={set('name')} className={inputCls} maxLength={40} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field id="rack-room" label="Hall / floor / cage">
            <input id="rack-room" value={f.room} onChange={set('room')} className={inputCls} />
          </Field>
          <Field id="rack-height" label="Height (U)">
            <input id="rack-height" type="number" min={1} max={60} value={f.heightU} onChange={set('heightU')} className={inputCls} />
          </Field>
        </div>
        <Field id="rack-power" label="Power budget (kW, optional)">
          <input id="rack-power" type="number" min={0} step="0.1" value={f.powerCapacityKw} onChange={set('powerCapacityKw')} className={inputCls} />
        </Field>
        <Field id="rack-notes" label="Notes (optional)">
          <textarea id="rack-notes" value={f.notes} onChange={set('notes')} rows={2} className={inputCls} />
        </Field>
        <div className="flex items-center justify-between">
          <button type="submit" disabled={!f.name.trim() || save.isPending} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
            {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} {editing ? 'Save' : 'Add rack'}
          </button>
          {editing && (
            <button type="button" onClick={() => confirm('Remove this rack? Only works when it is empty.') && remove.mutate()} className="text-sm text-red-400 hover:underline">
              Remove rack
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
