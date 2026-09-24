'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import * as Dialog from '@radix-ui/react-dialog';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { formatDistanceToNow } from 'date-fns';
import {
  Building2,
  Plus,
  Pencil,
  Trash2,
  X,
  Loader2,
  AlertTriangle,
  Network,
  ArrowRight,
} from 'lucide-react';
import { useSites, useCreateSite, useUpdateSite, useDeleteSite, type Site, type SiteInput } from '@/hooks/use-sites';
import { EmptyState } from '@/components/ui/empty-state';
import { PageLoader } from '@/components/ui/loading-spinner';

const CIDR_RE = /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/;
const IP_RE = /^(\d{1,3}\.){3}\d{1,3}$/;
const REGION_SUGGESTIONS = ['Delhi NCR', 'Mumbai', 'Chennai', 'Bengaluru', 'Hyderabad', 'Pune', 'Kolkata'];

const siteSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$/, '1–20 letters, digits, - or _'),
  city: z.string().trim().max(100).optional(),
  region: z.string().trim().max(100).optional(),
  subnets: z
    .string()
    .optional()
    .refine(
      (v) => splitSubnets(v).every((s) => CIDR_RE.test(s)),
      'One network per line in CIDR form, e.g. 10.12.12.0/24',
    ),
  gatewayTunnelIp: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || IP_RE.test(v), 'An IPv4 address, e.g. 10.250.0.11'),
  notes: z.string().max(2000).optional(),
});
type SiteForm = z.infer<typeof siteSchema>;

function splitSubnets(v?: string): string[] {
  return (v ?? '')
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function toInput(f: SiteForm): SiteInput {
  return {
    name: f.name,
    code: f.code.toUpperCase(),
    city: f.city || undefined,
    region: f.region || undefined,
    managementSubnets: splitSubnets(f.subnets),
    gatewayTunnelIp: f.gatewayTunnelIp || undefined,
    notes: f.notes || undefined,
  };
}

export default function SitesPage() {
  const { data, isLoading } = useSites();
  const createSite = useCreateSite();
  const updateSite = useUpdateSite();
  const deleteSite = useDeleteSite();
  const [editing, setEditing] = useState<Site | null>(null);
  const [open, setOpen] = useState(false);

  const sites = useMemo(() => data?.items ?? [], [data]);
  const grouped = useMemo(() => {
    const map = new Map<string, Site[]>();
    for (const s of sites) {
      const key = s.region?.trim() || 'Other locations';
      map.set(key, [...(map.get(key) ?? []), s]);
    }
    return [...map.entries()];
  }, [sites]);

  const form = useForm<SiteForm>({ resolver: zodResolver(siteSchema) });

  const openCreate = () => {
    setEditing(null);
    form.reset({ name: '', code: '', city: '', region: '', subnets: '', gatewayTunnelIp: '', notes: '' });
    setOpen(true);
  };

  const openEdit = (s: Site) => {
    setEditing(s);
    form.reset({
      name: s.name,
      code: s.code,
      city: s.city ?? '',
      region: s.region ?? '',
      subnets: s.managementSubnets.join('\n'),
      gatewayTunnelIp: s.gatewayTunnelIp ?? '',
      notes: s.notes ?? '',
    });
    setOpen(true);
  };

  const onSubmit = async (f: SiteForm) => {
    try {
      const res = editing
        ? await updateSite.mutateAsync({ id: editing.id, ...toInput(f) })
        : await createSite.mutateAsync(toInput(f));
      const moved = res.adoptedAssets > 0 ? ` ${res.adoptedAssets} existing server(s) moved into it.` : '';
      toast.success(`${editing ? 'Site updated' : 'Site added'}.${moved}`);
      for (const w of res.warnings ?? []) {
        toast.warning(`Overlapping network: ${w}. One VPN hub cannot route both without NAT.`, { duration: 10_000 });
      }
      setOpen(false);
    } catch (err) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error(msg ?? 'Could not save the site');
    }
  };

  const onDelete = (s: Site) => {
    const n = s.assetCounts.total;
    if (!confirm(`Delete site ${s.code}?${n ? ` Its ${n} server(s) stay, without a site.` : ''}`)) return;
    deleteSite.mutate(s.id, {
      onSuccess: () => toast.success(`Site ${s.code} deleted`),
      onError: () => toast.error('Could not delete the site'),
    });
  };

  const saving = createSite.isPending || updateSite.isPending;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Sites</h1>
          <p className="text-sm text-muted-foreground">
            Your data centers. Each site&apos;s VPN gateway lets NexusBMC reach the BMCs on its management network.
          </p>
        </div>
        <button
          onClick={openCreate}
          className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
        >
          <Plus className="h-4 w-4" />
          Add Site
        </button>
      </div>

      {isLoading ? (
        <PageLoader />
      ) : sites.length === 0 ? (
        <EmptyState
          icon={Building2}
          title="No sites yet"
          description="Add each data center with its BMC network (for example 10.12.12.0/24). Servers whose BMC IP falls in that network are placed in the site automatically."
          action={
            <button onClick={openCreate} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">
              Add your first site
            </button>
          }
        />
      ) : (
        <div className="space-y-8">
          {grouped.map(([region, list]) => (
            <section key={region} className="space-y-3">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {region} <span className="font-normal normal-case tracking-normal">· {list.length} site{list.length === 1 ? '' : 's'}</span>
              </h2>
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {list.map((s) => (
                  <SiteCard key={s.id} site={s} onEdit={() => openEdit(s)} onDelete={() => onDelete(s)} />
                ))}
              </div>
            </section>
          ))}
          {(data?.unassigned ?? 0) > 0 && (
            <Link href="/assets?siteId=none" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
              {data!.unassigned} server{data!.unassigned === 1 ? '' : 's'} not in any site
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
      )}

      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-background/60 backdrop-blur-sm" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-card p-6 shadow-xl">
            <div className="mb-5 flex items-center justify-between">
              <Dialog.Title className="text-lg font-semibold">{editing ? `Edit ${editing.code}` : 'Add Site'}</Dialog.Title>
              <Dialog.Close asChild>
                <button className="rounded-md p-1 text-muted-foreground hover:bg-accent" aria-label="Close">
                  <X className="h-4 w-4" />
                </button>
              </Dialog.Close>
            </div>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <div className="grid grid-cols-3 gap-3">
                <Field id="site-name" label="Name" error={form.formState.errors.name?.message} className="col-span-2">
                  <input id="site-name" {...form.register('name')} placeholder="Noida DC-1" className={inputCls} />
                </Field>
                <Field id="site-code" label="Code" error={form.formState.errors.code?.message}>
                  <input id="site-code" {...form.register('code')} placeholder="NOI-1" className={`${inputCls} uppercase`} />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field id="site-city" label="City">
                  <input id="site-city" {...form.register('city')} placeholder="Noida" className={inputCls} />
                </Field>
                <Field id="site-region" label="Region">
                  <input id="site-region" list="site-regions" {...form.register('region')} placeholder="Delhi NCR" className={inputCls} />
                  <datalist id="site-regions">
                    {[...new Set([...sites.map((s) => s.region).filter(Boolean), ...REGION_SUGGESTIONS])].map((r) => (
                      <option key={r as string} value={r as string} />
                    ))}
                  </datalist>
                </Field>
              </div>
              <Field
                id="site-subnets"
                label="BMC / management networks"
                hint="One per line. Servers whose BMC IP is inside one of these join this site automatically."
                error={form.formState.errors.subnets?.message}
              >
                <textarea id="site-subnets" rows={3} {...form.register('subnets')} placeholder={'10.12.12.0/24\n10.12.14.0/24'} className={`${inputCls} font-mono`} />
              </Field>
              <Field
                id="site-gw"
                label="VPN gateway tunnel IP (optional)"
                hint="From the multi-site VPN setup, e.g. 10.250.0.11."
                error={form.formState.errors.gatewayTunnelIp?.message}
              >
                <input id="site-gw" {...form.register('gatewayTunnelIp')} placeholder="10.250.0.11" className={`${inputCls} font-mono`} />
              </Field>
              <Field id="site-notes" label="Notes (optional)">
                <textarea id="site-notes" rows={2} {...form.register('notes')} placeholder="Cage / rack row, DC contact, remote hands number" className={inputCls} />
              </Field>
              <div className="flex justify-end gap-3 pt-2">
                <Dialog.Close asChild>
                  <button type="button" className="rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-accent">Cancel</button>
                </Dialog.Close>
                <button type="submit" disabled={saving} className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60">
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {editing ? 'Save' : 'Add Site'}
                </button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}

const inputCls =
  'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';

function Field({
  id,
  label,
  hint,
  error,
  className,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`space-y-1.5 ${className ?? ''}`}>
      <label htmlFor={id} className="text-sm font-medium text-foreground">{label}</label>
      {children}
      {error ? <p className="text-xs text-red-500">{error}</p> : hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function SiteCard({ site, onEdit, onDelete }: { site: Site; onEdit: () => void; onDelete: () => void }) {
  const c = site.assetCounts;
  const healthy = c.total > 0 && c.offline === 0 && c.degraded === 0;
  return (
    <div className="flex flex-col rounded-xl border border-border bg-card">
      <div className="flex items-start justify-between gap-3 p-4 pb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-primary/10 px-1.5 py-0.5 font-mono text-xs font-semibold text-primary">{site.code}</span>
            <h3 className="truncate font-semibold text-foreground">{site.name}</h3>
          </div>
          {site.city && <p className="mt-0.5 text-xs text-muted-foreground">{site.city}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button onClick={onEdit} className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={`Edit ${site.code}`}>
            <Pencil className="h-3.5 w-3.5" />
          </button>
          <button onClick={onDelete} className="rounded-md p-1.5 text-muted-foreground hover:bg-red-500/10 hover:text-red-500" aria-label={`Delete ${site.code}`}>
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {site.linkSuspect && (
        <div className="mx-4 mb-3 flex items-start gap-2 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-500">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          All {c.total} servers are offline at once. Check this site&apos;s VPN link before the servers.
        </div>
      )}

      <dl className="grid grid-cols-4 gap-2 px-4 text-center">
        <Stat label="Servers" value={c.total} />
        <Stat label="Online" value={c.online} tone={c.online > 0 ? 'text-green-500' : undefined} />
        <Stat label="Offline" value={c.offline} tone={c.offline > 0 ? 'text-red-500' : undefined} />
        <Stat label="Alerts" value={site.openAlerts} tone={site.openAlerts > 0 ? 'text-orange-500' : undefined} />
      </dl>

      <div className="mb-4 mt-3 flex flex-wrap gap-1.5 px-4">
        {site.managementSubnets.length === 0 ? (
          <span className="text-xs text-muted-foreground">No networks set. Servers must be assigned by hand.</span>
        ) : (
          site.managementSubnets.map((n) => (
            <span key={n} className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
              <Network className="h-3 w-3" />
              {n}
            </span>
          ))
        )}
      </div>

      <div className="mt-auto flex items-center justify-between gap-2 border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
        <span>
          {site.lastSeenAt
            ? `Last answer ${formatDistanceToNow(new Date(site.lastSeenAt), { addSuffix: true })}`
            : c.total === 0
              ? 'No servers yet'
              : 'No server has answered yet'}
          {healthy && ' · all healthy'}
        </span>
        <Link href={`/assets?siteId=${site.id}`} className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
          Servers <ArrowRight className="h-3 w-3" />
        </Link>
      </div>
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-lg bg-muted/40 py-2">
      <dd className={`text-lg font-semibold tabular-nums ${tone ?? 'text-foreground'}`}>{value}</dd>
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
    </div>
  );
}
