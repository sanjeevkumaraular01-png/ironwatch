'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowRight, Building, Loader2, MapPin, Plus, Sparkles, Zap } from 'lucide-react';
import { apiGet, apiPost } from '@/lib/api';
import { errText, kw, LocationRow, UpDown, UsageBar, useIsAdmin } from '@/components/locations/locations-shared';
import { LocationForm } from '@/components/locations/location-form';

interface ListResponse {
  locations: LocationRow[];
  unlinked: Array<{ name: string; devices: number }>;
  unassigned: number;
}

export default function LocationsPage() {
  const qc = useQueryClient();
  const admin = useIsAdmin();
  const [adding, setAdding] = useState(false);
  const { data, isLoading } = useQuery({ queryKey: ['locations'], queryFn: () => apiGet<ListResponse>('/locations'), refetchInterval: 60_000 });
  const importAll = useMutation({
    mutationFn: () => apiPost<{ newLocations: number; newRacks: number }>('/locations/import'),
    onSuccess: (r) => {
      toast.success(`Added ${r.newLocations} location${r.newLocations === 1 ? '' : 's'} and ${r.newRacks} rack${r.newRacks === 1 ? '' : 's'}`);
      qc.invalidateQueries({ queryKey: ['locations'] });
    },
    onError: (e) => toast.error(errText(e)),
  });

  const totals = (data?.locations ?? []).reduce(
    (t, l) => ({ devices: t.devices + l.devices, up: t.up + l.up, down: t.down + l.down, powerW: t.powerW + l.powerW, racks: t.racks + l.racks, usedU: t.usedU + l.rackSpace.usedU, totalU: t.totalU + l.rackSpace.totalU }),
    { devices: 0, up: 0, down: 0, powerW: 0, racks: 0, usedU: 0, totalU: 0 },
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <MapPin className="h-6 w-6 text-primary" /> Locations
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">Data centers and racks: how full each one is, how much power it draws and which servers are up.</p>
        </div>
        {admin && (
          <button onClick={() => setAdding(true)} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90">
            <Plus className="h-4 w-4" /> New location
          </button>
        )}
      </div>

      {!!data?.unlinked.length && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 text-sm">
          <Sparkles className="h-4 w-4 shrink-0 text-primary" />
          <p className="flex-1">
            {data.unlinked.length} data-center name{data.unlinked.length === 1 ? '' : 's'} on your servers {data.unlinked.length === 1 ? 'has' : 'have'} no location yet:{' '}
            <span className="text-muted-foreground">{data.unlinked.map((u) => `${u.name} (${u.devices})`).join(', ')}</span>
          </p>
          {admin && (
            <button onClick={() => importAll.mutate()} disabled={importAll.isPending} className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground disabled:opacity-50">
              {importAll.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Set them up with their racks
            </button>
          )}
        </div>
      )}

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className="px-5 py-3 font-medium">Location</th>
                <th className="px-3 py-3 font-medium">Rack space</th>
                <th className="px-3 py-3 text-right font-medium">Power</th>
                <th className="px-3 py-3 text-right font-medium">Racks</th>
                <th className="px-3 py-3 text-right font-medium">Devices</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="px-5 py-6 text-muted-foreground">
                    <Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading…
                  </td>
                </tr>
              ) : !data?.locations.length ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-muted-foreground">
                    No locations yet. {admin ? 'Add one, or set them up from the names already on your servers.' : ''}
                  </td>
                </tr>
              ) : (
                data.locations.map((l) => {
                  const capW = l.powerCapacityKw ? l.powerCapacityKw * 1000 : null;
                  return (
                    <tr key={l.id} className="group border-b border-border/60 last:border-0 hover:bg-muted/30">
                      <td className="px-5 py-3">
                        <Link href={`/locations/${l.id}`} className="flex items-center gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                            <Building className="h-4 w-4" />
                          </span>
                          <span className="min-w-0">
                            <span className="block font-medium text-foreground">{l.name}</span>
                            <span className="block truncate text-xs text-muted-foreground">{[l.provider, l.city].filter(Boolean).join(' · ') || 'No details yet'}</span>
                          </span>
                        </Link>
                      </td>
                      <td className="px-3 py-3">
                        <div className="w-40 space-y-1">
                          <div className="flex justify-between text-xs tabular-nums">
                            <span className="text-foreground">{l.rackSpace.percent === null ? '—' : `${l.rackSpace.percent}%`}</span>
                            <span className="text-muted-foreground">{l.rackSpace.totalU ? `${l.rackSpace.usedU}/${l.rackSpace.totalU} U` : 'no racks'}</span>
                          </div>
                          <UsageBar percent={l.rackSpace.percent} />
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        <span className="inline-flex items-center gap-1 text-foreground">
                          <Zap className="h-3.5 w-3.5 text-amber-400" /> {l.powerA} A
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {kw(l.powerW)}
                          {capW ? ` of ${l.powerCapacityKw} kW` : ''}
                          {l.measured < l.devices ? ` · ${l.measured}/${l.devices} measured` : ''}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">{l.racks}</td>
                      <td className="px-3 py-3 text-right">
                        <span className="block font-medium tabular-nums">{l.devices}</span>
                        <UpDown up={l.up} down={l.down} />
                      </td>
                      <td className="pr-4">
                        <Link href={`/locations/${l.id}`} aria-label={`Open ${l.name}`}>
                          <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
            {!!data?.locations.length && (
              <tfoot>
                <tr className="border-t border-border bg-muted/20 text-xs text-muted-foreground">
                  <td className="px-5 py-2.5 font-medium">All locations</td>
                  <td className="px-3 py-2.5 tabular-nums">{totals.totalU ? `${Math.round((totals.usedU / totals.totalU) * 1000) / 10}% · ${totals.usedU}/${totals.totalU} U` : '—'}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {Math.round((totals.powerW / 230) * 10) / 10} A · {kw(totals.powerW)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{totals.racks}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {totals.devices} · <span className="text-emerald-400">↑{totals.up}</span> <span className={totals.down ? 'text-red-400' : ''}>↓{totals.down}</span>
                  </td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      <p className="text-xs text-muted-foreground">
        Power is the latest reading from each server&apos;s BMC (amps at 230 V). Servers whose BMC does not report power are not counted.
        {data?.unassigned ? ` ${data.unassigned} server${data.unassigned === 1 ? ' has' : 's have'} no data center set.` : ''}
      </p>

      <LocationForm open={adding} onOpenChange={setAdding} />
    </div>
  );
}
