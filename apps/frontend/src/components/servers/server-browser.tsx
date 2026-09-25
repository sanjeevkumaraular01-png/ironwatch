'use client';

/**
 * Explorer-style server browser shared by the KVM and IPMI pages: search, Sort, a View menu with
 * eight layouts (like Windows Explorer), a Details pane or Preview pane on the right, and a
 * status bar. Each page supplies what its panes show and what "open" (double-click) does.
 */
import { useEffect, useMemo, useState } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { formatDistanceToNow } from 'date-fns';
import {
  Monitor,
  Server,
  Search,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronRight,
  Square,
  LayoutGrid,
  Grid3x3,
  List,
  Table2,
  LayoutPanelLeft,
  Rows3,
  PanelRight,
  Eye,
} from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { PageLoader } from '@/components/ui/loading-spinner';

// ─── Shared types and helpers ───────────────────────────────────────────────

export interface BrowserAsset {
  id: string;
  hostname: string;
  ipAddress: string;
  ipmiAddress?: string;
  vendor?: string;
  model?: string;
  status: string;
  assetType?: string;
  managementUrl?: string | null;
  lastSeenAt?: string | null;
}

export type ViewMode = 'xl' | 'lg' | 'md' | 'sm' | 'list' | 'details' | 'tiles' | 'content';
export type Pane = 'details' | 'preview' | 'none';
type SortKey = 'name' | 'status' | 'address' | 'lastSeen';

interface Prefs {
  view: ViewMode;
  pane: Pane;
  sort: SortKey;
  desc: boolean;
  showOffline: boolean;
  showAddress: boolean;
}

export interface Thumb {
  src: string;
  at: number;
}

const VIEWS: { key: ViewMode; label: string; icon: typeof Square }[] = [
  { key: 'xl', label: 'Extra large icons', icon: Square },
  { key: 'lg', label: 'Large icons', icon: Square },
  { key: 'md', label: 'Medium icons', icon: LayoutGrid },
  { key: 'sm', label: 'Small icons', icon: Grid3x3 },
  { key: 'list', label: 'List', icon: List },
  { key: 'details', label: 'Details', icon: Table2 },
  { key: 'tiles', label: 'Tiles', icon: LayoutPanelLeft },
  { key: 'content', label: 'Content', icon: Rows3 },
];

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'status', label: 'Status' },
  { key: 'address', label: 'BMC address' },
  { key: 'lastSeen', label: 'Last seen' },
];

const DEFAULT_PREFS: Prefs = { view: 'lg', pane: 'details', sort: 'name', desc: false, showOffline: true, showAddress: true };

/** Console screenshots captured by the KVM page, shown as server thumbnails everywhere. */
export const THUMBS_KEY = 'ironwatch.kvm.thumbs';

export function readStore<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

export function writeStore(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or blocked: preferences simply are not remembered
  }
}

export const bmcAddress = (a: BrowserAsset) => a.ipmiAddress || a.ipAddress;
export const statusLabel = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
const isOnline = (a: BrowserAsset) => a.status === 'ONLINE';
const ipKey = (ip: string) => ip.split('.').map((p) => p.padStart(3, '0')).join('.');

/** The BMC's own web UI (iDRAC, iLO, XClarity, OpenBMC); BMCs serve HTTPS. */
export function bmcWebUrl(a: BrowserAsset): string {
  return a.managementUrl || `https://${bmcAddress(a)}`;
}

export function StatusDot({ status, className = '' }: { status: string; className?: string }) {
  const color = status === 'ONLINE' ? 'bg-green-500' : status === 'DEGRADED' || status === 'CRITICAL' ? 'bg-amber-500' : 'bg-slate-400';
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${color} ${className}`} aria-label={status.toLowerCase()} />;
}

/** A server drawn as a screen: its last captured console image, or a server glyph. */
function ScreenIcon({ thumb, size, status }: { thumb?: Thumb; size: 'xl' | 'lg' | 'md'; status: string }) {
  const box = size === 'md' ? 'h-12 w-16' : 'aspect-video w-full';
  const glyph = size === 'xl' ? 'h-10 w-10' : size === 'lg' ? 'h-7 w-7' : 'h-5 w-5';
  return (
    <div className={`relative ${box} overflow-hidden rounded-md border border-border bg-slate-900`}>
      {thumb ? (
        <img src={thumb.src} alt="" className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full w-full items-center justify-center">
          <Server className={`${glyph} text-slate-500`} />
        </div>
      )}
      <StatusDot status={status} className="absolute right-1.5 top-1.5 ring-2 ring-slate-900" />
    </div>
  );
}

// ─── Browser ────────────────────────────────────────────────────────────────

export interface ServerBrowserProps<A extends BrowserAsset> {
  title: string;
  subtitle: string;
  /** localStorage key for this page's view/pane/sort choices */
  prefsKey: string;
  assets: A[];
  isLoading: boolean;
  emptyTitle: string;
  emptyDescription: string;
  selected: A | null;
  onSelect: (a: A | null) => void;
  /** Double-click or Enter */
  onOpen: (a: A) => void;
  thumbs?: Record<string, Thumb>;
  /** Primary button(s) at the end of the toolbar, e.g. Connect or Open */
  actions?: React.ReactNode;
  renderDetails: (a: A) => React.ReactNode;
  renderPreview: (a: A) => React.ReactNode;
  previewHint?: string;
}

export function ServerBrowser<A extends BrowserAsset>(props: ServerBrowserProps<A>) {
  const { title, subtitle, prefsKey, assets: allAssets, isLoading, selected, onSelect, onOpen, thumbs = {}, actions } = props;
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [search, setSearch] = useState('');

  useEffect(() => setPrefs(readStore(prefsKey, DEFAULT_PREFS)), [prefsKey]);
  const updatePrefs = (patch: Partial<Prefs>) =>
    setPrefs((p) => {
      const next = { ...p, ...patch };
      writeStore(prefsKey, next);
      return next;
    });

  const assets = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = allAssets.filter(
      (a) =>
        (prefs.showOffline || isOnline(a)) &&
        (!q || [a.hostname, a.ipAddress, a.ipmiAddress, a.vendor, a.model].some((v) => v?.toLowerCase().includes(q))),
    );
    const cmp: Record<SortKey, (a: A, b: A) => number> = {
      name: (a, b) => a.hostname.localeCompare(b.hostname, undefined, { numeric: true }),
      status: (a, b) => Number(isOnline(b)) - Number(isOnline(a)) || a.hostname.localeCompare(b.hostname),
      address: (a, b) => ipKey(bmcAddress(a)).localeCompare(ipKey(bmcAddress(b))),
      lastSeen: (a, b) => (b.lastSeenAt ?? '').localeCompare(a.lastSeenAt ?? ''),
    };
    const sorted = [...filtered].sort(cmp[prefs.sort]);
    return prefs.desc ? sorted.reverse() : sorted;
  }, [allAssets, search, prefs.showOffline, prefs.sort, prefs.desc]);

  return (
    <div className="flex h-full min-h-[34rem] flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{title}</h1>
          <p className="text-sm text-muted-foreground">{subtitle}</p>
        </div>
        <Toolbar prefs={prefs} updatePrefs={updatePrefs} search={search} setSearch={setSearch} actions={actions} />
      </div>

      <div className="flex min-h-0 flex-1 gap-4">
        <section
          className="min-w-0 flex-1 overflow-y-auto rounded-xl border border-border bg-card p-3"
          aria-label="Servers"
          onClick={(e) => {
            if (e.target === e.currentTarget) onSelect(null);
          }}
        >
          {isLoading ? (
            <PageLoader />
          ) : allAssets.length === 0 ? (
            <EmptyState icon={Server} title={props.emptyTitle} description={props.emptyDescription} />
          ) : assets.length === 0 ? (
            <EmptyState icon={Search} title="Nothing matches" description="Change the search or turn on View → Show → Offline servers." />
          ) : (
            <ServerCollection
              assets={assets}
              view={prefs.view}
              showAddress={prefs.showAddress}
              thumbs={thumbs}
              selectedId={selected?.id ?? null}
              onSelect={onSelect}
              onOpen={onOpen}
            />
          )}
        </section>

        {prefs.pane !== 'none' && (
          <aside
            className="hidden w-80 shrink-0 overflow-y-auto rounded-xl border border-border bg-card lg:block"
            aria-label={prefs.pane === 'details' ? 'Details pane' : 'Preview pane'}
          >
            {!selected ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
                {prefs.pane === 'details' ? <PanelRight className="h-6 w-6" /> : <Eye className="h-6 w-6" />}
                {prefs.pane === 'details' ? 'Select a server to see its details.' : props.previewHint ?? 'Select a server to preview it.'}
              </div>
            ) : prefs.pane === 'details' ? (
              props.renderDetails(selected)
            ) : (
              props.renderPreview(selected)
            )}
          </aside>
        )}
      </div>

      {/* Status bar, like Explorer's */}
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>
          {assets.length} server{assets.length === 1 ? '' : 's'}
          {assets.length !== allAssets.length && ` of ${allAssets.length}`}
          {selected && ' · 1 selected'}
        </span>
        <div className="flex gap-1">
          {(['details', 'lg'] as const).map((v) => {
            const Icon = v === 'details' ? Table2 : LayoutGrid;
            return (
              <button
                key={v}
                onClick={() => updatePrefs({ view: v })}
                aria-label={v === 'details' ? 'Details view' : 'Large icons view'}
                className={`rounded p-1 ${prefs.view === v ? 'bg-muted text-foreground' : 'hover:bg-accent'}`}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ─── Toolbar: search, Sort, View ────────────────────────────────────────────

const menuCls = 'z-50 min-w-[14rem] rounded-lg border border-border bg-popover p-1 text-sm shadow-lg';
const itemCls =
  'relative flex cursor-pointer select-none items-center gap-2.5 rounded-md py-1.5 pl-8 pr-3 text-foreground outline-none data-[highlighted]:bg-accent';
const dot = <span className="block h-1.5 w-1.5 rounded-full bg-foreground" />;

function Toolbar({
  prefs,
  updatePrefs,
  search,
  setSearch,
  actions,
}: {
  prefs: Prefs;
  updatePrefs: (p: Partial<Prefs>) => void;
  search: string;
  setSearch: (s: string) => void;
  actions?: React.ReactNode;
}) {
  const current = VIEWS.find((v) => v.key === prefs.view) ?? VIEWS[1];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <input
          id="server-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search servers"
          aria-label="Search servers"
          className="w-52 rounded-lg border border-border bg-background py-2 pl-8 pr-3 text-sm focus:border-primary focus:outline-none"
        />
      </div>

      <DropdownMenu.Root>
        <DropdownMenu.Trigger className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-accent">
          <ArrowUpDown className="h-3.5 w-3.5" /> Sort <ChevronDown className="h-3 w-3 text-muted-foreground" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={6} className={menuCls}>
            <DropdownMenu.RadioGroup value={prefs.sort} onValueChange={(v) => updatePrefs({ sort: v as SortKey })}>
              {SORTS.map((s) => (
                <DropdownMenu.RadioItem key={s.key} value={s.key} className={itemCls}>
                  <DropdownMenu.ItemIndicator className="absolute left-2.5">{dot}</DropdownMenu.ItemIndicator>
                  {s.label}
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
            <DropdownMenu.RadioGroup value={prefs.desc ? 'desc' : 'asc'} onValueChange={(v) => updatePrefs({ desc: v === 'desc' })}>
              {[
                ['asc', 'Ascending'],
                ['desc', 'Descending'],
              ].map(([v, label]) => (
                <DropdownMenu.RadioItem key={v} value={v} className={itemCls}>
                  <DropdownMenu.ItemIndicator className="absolute left-2.5">{dot}</DropdownMenu.ItemIndicator>
                  {label}
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      <DropdownMenu.Root>
        <DropdownMenu.Trigger className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-accent">
          <current.icon className="h-3.5 w-3.5" /> View <ChevronDown className="h-3 w-3 text-muted-foreground" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={6} className={menuCls}>
            <DropdownMenu.RadioGroup value={prefs.view} onValueChange={(v) => updatePrefs({ view: v as ViewMode })}>
              {VIEWS.map((v) => (
                <DropdownMenu.RadioItem key={v.key} value={v.key} className={itemCls}>
                  <DropdownMenu.ItemIndicator className="absolute left-2.5">{dot}</DropdownMenu.ItemIndicator>
                  <v.icon className={`${v.key === 'xl' ? 'h-4 w-4' : 'h-3.5 w-3.5'} text-muted-foreground`} />
                  {v.label}
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
            {/* The two panes share the right side, so turning one on turns the other off */}
            {(
              [
                ['details', 'Details pane', PanelRight],
                ['preview', 'Preview pane', Eye],
              ] as const
            ).map(([key, label, Icon]) => (
              <DropdownMenu.CheckboxItem
                key={key}
                checked={prefs.pane === key}
                onCheckedChange={(c) => updatePrefs({ pane: c ? key : 'none' })}
                className={itemCls}
              >
                <DropdownMenu.ItemIndicator className="absolute left-2.5">{dot}</DropdownMenu.ItemIndicator>
                <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                {label}
              </DropdownMenu.CheckboxItem>
            ))}
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
            <DropdownMenu.Sub>
              <DropdownMenu.SubTrigger className={`${itemCls} justify-between`}>
                Show <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
              </DropdownMenu.SubTrigger>
              <DropdownMenu.Portal>
                <DropdownMenu.SubContent sideOffset={4} className={menuCls}>
                  <DropdownMenu.CheckboxItem checked={prefs.showOffline} onCheckedChange={(c) => updatePrefs({ showOffline: !!c })} className={itemCls}>
                    <DropdownMenu.ItemIndicator className="absolute left-2">
                      <Check className="h-3.5 w-3.5" />
                    </DropdownMenu.ItemIndicator>
                    Offline servers
                  </DropdownMenu.CheckboxItem>
                  <DropdownMenu.CheckboxItem checked={prefs.showAddress} onCheckedChange={(c) => updatePrefs({ showAddress: !!c })} className={itemCls}>
                    <DropdownMenu.ItemIndicator className="absolute left-2">
                      <Check className="h-3.5 w-3.5" />
                    </DropdownMenu.ItemIndicator>
                    BMC addresses
                  </DropdownMenu.CheckboxItem>
                </DropdownMenu.SubContent>
              </DropdownMenu.Portal>
            </DropdownMenu.Sub>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      {actions}
    </div>
  );
}

// ─── The eight views ────────────────────────────────────────────────────────

function ServerCollection<A extends BrowserAsset>({
  assets,
  view,
  showAddress,
  thumbs,
  selectedId,
  onSelect,
  onOpen,
}: {
  assets: A[];
  view: ViewMode;
  showAddress: boolean;
  thumbs: Record<string, Thumb>;
  selectedId: string | null;
  onSelect: (a: A) => void;
  onOpen: (a: A) => void;
}) {
  const itemProps = (a: A) => ({
    onClick: () => onSelect(a),
    onDoubleClick: () => onOpen(a),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        onOpen(a);
      }
    },
    'aria-pressed': selectedId === a.id,
    title: `${a.hostname} · ${bmcAddress(a)}`,
  });
  const sel = (a: A) => (selectedId === a.id ? 'bg-primary/10 ring-1 ring-primary/60' : 'hover:bg-accent/60');
  const addr = (a: A, cls = '') =>
    showAddress ? <span className={`truncate font-mono text-[11px] text-muted-foreground ${cls}`}>{bmcAddress(a)}</span> : null;
  const seen = (a: A) => (a.lastSeenAt ? formatDistanceToNow(new Date(a.lastSeenAt), { addSuffix: true }) : 'never');
  const vm = (a: A) => [a.vendor, a.model].filter(Boolean).join(' ');

  if (view === 'xl' || view === 'lg' || view === 'md') {
    const cols = view === 'xl' ? 'minmax(15rem,1fr)' : view === 'lg' ? 'minmax(10.5rem,1fr)' : 'minmax(7.5rem,1fr)';
    return (
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, ${cols})` }}>
        {assets.map((a) => (
          <button key={a.id} {...itemProps(a)} className={`flex flex-col items-center gap-2 rounded-lg p-2.5 text-center outline-none focus-visible:ring-2 focus-visible:ring-primary ${sel(a)}`}>
            <ScreenIcon thumb={thumbs[a.id]} size={view} status={a.status} />
            <span className="flex w-full min-w-0 flex-col items-center">
              <span className={`w-full truncate font-medium text-foreground ${view === 'md' ? 'text-xs' : 'text-sm'}`}>{a.hostname}</span>
              {view !== 'md' && addr(a, 'w-full')}
            </span>
          </button>
        ))}
      </div>
    );
  }

  if (view === 'sm' || view === 'list') {
    return (
      <div
        className={view === 'sm' ? 'grid gap-0.5' : 'gap-x-3'}
        style={view === 'sm' ? { gridTemplateColumns: 'repeat(auto-fill, minmax(12rem, 1fr))' } : { columnWidth: '15rem' }}
      >
        {assets.map((a) => (
          <button key={a.id} {...itemProps(a)} className={`flex w-full break-inside-avoid items-center gap-2 rounded-md px-2 py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-primary ${sel(a)}`}>
            <StatusDot status={a.status} />
            <Monitor className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 truncate text-sm text-foreground">{a.hostname}</span>
            {view === 'list' && addr(a, 'ml-auto shrink-0')}
          </button>
        ))}
      </div>
    );
  }

  if (view === 'details') {
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th className="px-3 py-2 font-medium">Name</th>
              {showAddress && <th className="px-3 py-2 font-medium">BMC address</th>}
              <th className="px-3 py-2 font-medium">Vendor / model</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 font-medium">Last seen</th>
            </tr>
          </thead>
          <tbody>
            {assets.map((a) => (
              <tr
                key={a.id}
                tabIndex={0}
                {...itemProps(a)}
                className={`cursor-default border-b border-border outline-none last:border-0 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
                  selectedId === a.id ? 'bg-primary/10' : 'hover:bg-accent/60'
                }`}
              >
                <td className="px-3 py-2">
                  <span className="flex items-center gap-2">
                    <Monitor className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="truncate font-medium text-foreground">{a.hostname}</span>
                  </span>
                </td>
                {showAddress && <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{bmcAddress(a)}</td>}
                <td className="px-3 py-2 text-muted-foreground">{vm(a) || '—'}</td>
                <td className="px-3 py-2">
                  <span className="flex items-center gap-1.5 text-xs text-foreground">
                    <StatusDot status={a.status} />
                    {statusLabel(a.status)}
                  </span>
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-xs text-muted-foreground">{seen(a)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (view === 'tiles') {
    return (
      <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(17rem, 1fr))' }}>
        {assets.map((a) => (
          <button key={a.id} {...itemProps(a)} className={`flex items-center gap-3 rounded-lg p-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-primary ${sel(a)}`}>
            <ScreenIcon thumb={thumbs[a.id]} size="md" status={a.status} />
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-sm font-medium text-foreground">{a.hostname}</span>
              <span className="truncate text-xs text-muted-foreground">{vm(a) || 'Server'}</span>
              {addr(a)}
            </span>
          </button>
        ))}
      </div>
    );
  }

  // content
  return (
    <div className="divide-y divide-border">
      {assets.map((a) => (
        <button key={a.id} {...itemProps(a)} className={`flex w-full items-center gap-4 rounded-md px-3 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-primary ${sel(a)}`}>
          <ScreenIcon thumb={thumbs[a.id]} size="md" status={a.status} />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-medium text-foreground">{a.hostname}</span>
            {addr(a)}
          </span>
          <span className="hidden min-w-0 flex-1 flex-col text-xs sm:flex">
            <span className="text-muted-foreground">Vendor / model</span>
            <span className="truncate text-foreground">{vm(a) || '—'}</span>
          </span>
          <span className="hidden w-32 shrink-0 flex-col text-xs md:flex">
            <span className="text-muted-foreground">Last seen</span>
            <span className="text-foreground">{seen(a)}</span>
          </span>
          <span className="flex w-20 shrink-0 items-center gap-1.5 text-xs text-foreground">
            <StatusDot status={a.status} />
            {statusLabel(a.status)}
          </span>
        </button>
      ))}
    </div>
  );
}

// ─── Pane building blocks ───────────────────────────────────────────────────

export function PaneField({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-3 py-1.5 text-xs">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className={`min-w-0 truncate text-right text-foreground ${mono ? 'font-mono' : ''}`}>{value}</dd>
    </div>
  );
}

export function PaneHeader({ asset, icon: Icon = Monitor }: { asset: BrowserAsset; icon?: typeof Monitor }) {
  return (
    <div className="flex items-center gap-3">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted">
        <Icon className="h-5 w-5 text-muted-foreground" />
      </div>
      <div className="min-w-0">
        <h2 className="truncate font-semibold text-foreground">{asset.hostname}</h2>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <StatusDot status={asset.status} />
          {statusLabel(asset.status)}
        </p>
      </div>
    </div>
  );
}
