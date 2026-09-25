'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import type RFB from '@novnc/novnc/lib/rfb';
import {
  Monitor,
  Server,
  Maximize2,
  Keyboard,
  Lock,
  Unlock,
  Loader2,
  KeyRound,
  ExternalLink,
  Search,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronRight,
  ArrowLeft,
  Square,
  LayoutGrid,
  Grid3x3,
  List,
  Table2,
  LayoutPanelLeft,
  Rows3,
  PanelRight,
  Eye,
  ImageOff,
} from 'lucide-react';
import { apiGet, apiPost, apiDelete } from '@/lib/api';
import { EmptyState } from '@/components/ui/empty-state';
import { PageLoader } from '@/components/ui/loading-spinner';

// ─── Types and helpers ──────────────────────────────────────────────────────

interface Asset {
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

interface KvmSession {
  id: string;
  token: string;
  host: string;
  port: number;
  wsPath: string;
  expiresAt: string;
}

type ConnState = 'idle' | 'connecting' | 'connected' | 'error';
type ViewMode = 'xl' | 'lg' | 'md' | 'sm' | 'list' | 'details' | 'tiles' | 'content';
type Pane = 'details' | 'preview' | 'none';
type SortKey = 'name' | 'status' | 'address' | 'lastSeen';

interface Prefs {
  view: ViewMode;
  pane: Pane;
  sort: SortKey;
  desc: boolean;
  showOffline: boolean;
  showAddress: boolean;
}

interface Thumb {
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
const PREFS_KEY = 'ironwatch.kvm.prefs';
const THUMBS_KEY = 'ironwatch.kvm.thumbs';

function readStore<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function writeStore(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or blocked: preferences simply are not remembered
  }
}

/** Dell iDRAC: its optional VNC server listens on 5901 by default and is off out of the box. */
function isDell(a: Asset): boolean {
  return /dell|idrac/i.test(`${a.vendor ?? ''} ${a.model ?? ''} ${a.assetType ?? ''}`);
}

/** The BMC's own web UI, which has its own HTML5 console (iDRAC, iLO, XClarity, OpenBMC). */
function bmcWebUrl(a: Asset): string {
  return a.managementUrl || `https://${a.ipmiAddress || a.ipAddress}`;
}

const bmcAddress = (a: Asset) => a.ipmiAddress || a.ipAddress;
const isOnline = (a: Asset) => a.status === 'ONLINE';
const ipKey = (ip: string) => ip.split('.').map((p) => p.padStart(3, '0')).join('.');

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
// Relative API URL (behind nginx) means the WebSocket lives on the page's own origin.
function wsBase(): string {
  const origin = API_URL.replace(/\/api\/v1\/?$/, '') || window.location.origin;
  return origin.replace(/^http/, 'ws');
}

function StatusDot({ status, className = '' }: { status: string; className?: string }) {
  const color = status === 'ONLINE' ? 'bg-green-500' : status === 'DEGRADED' || status === 'CRITICAL' ? 'bg-amber-500' : 'bg-slate-400';
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${color} ${className}`} aria-label={status.toLowerCase()} />;
}

/** A server drawn as a screen: its last captured console image, or a monitor glyph. */
function ScreenIcon({ thumb, size, status }: { thumb?: Thumb; size: 'xl' | 'lg' | 'md' | 'sm'; status: string }) {
  if (size === 'sm') return <Monitor className="h-4 w-4 shrink-0 text-muted-foreground" />;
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

// ─── Page ───────────────────────────────────────────────────────────────────

export default function KvmPage() {
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [thumbs, setThumbs] = useState<Record<string, Thumb>>({});
  const [search, setSearch] = useState('');
  const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null);
  const [port, setPort] = useState(5900);
  const [state, setState] = useState<ConnState>('idle');
  const [statusText, setStatusText] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [session, setSession] = useState<KvmSession | null>(null);

  const panelRef = useRef<HTMLDivElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const rfbRef = useRef<RFB | null>(null);

  // Remembered per browser: view, panes, sort
  useEffect(() => {
    setPrefs(readStore(PREFS_KEY, DEFAULT_PREFS));
    setThumbs(readStore<Record<string, Thumb>>(THUMBS_KEY, {}));
  }, []);
  const updatePrefs = (patch: Partial<Prefs>) =>
    setPrefs((p) => {
      const next = { ...p, ...patch };
      writeStore(PREFS_KEY, next);
      return next;
    });

  const { data: assetsData, isLoading } = useQuery({
    queryKey: ['kvm-assets'],
    queryFn: () => apiGet<{ items: Asset[] }>('/assets', { limit: 100 }),
    staleTime: 30_000,
  });
  const allAssets = useMemo(() => assetsData?.items ?? [], [assetsData]);

  const assets = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = allAssets.filter(
      (a) =>
        (prefs.showOffline || isOnline(a)) &&
        (!q || [a.hostname, a.ipAddress, a.ipmiAddress, a.vendor, a.model].some((v) => v?.toLowerCase().includes(q))),
    );
    const cmp: Record<SortKey, (a: Asset, b: Asset) => number> = {
      name: (a, b) => a.hostname.localeCompare(b.hostname, undefined, { numeric: true }),
      status: (a, b) => Number(isOnline(b)) - Number(isOnline(a)) || a.hostname.localeCompare(b.hostname),
      address: (a, b) => ipKey(bmcAddress(a)).localeCompare(ipKey(bmcAddress(b))),
      lastSeen: (a, b) => (b.lastSeenAt ?? '').localeCompare(a.lastSeenAt ?? ''),
    };
    const sorted = [...filtered].sort(cmp[prefs.sort]);
    return prefs.desc ? sorted.reverse() : sorted;
  }, [allAssets, search, prefs.showOffline, prefs.sort, prefs.desc]);

  // ── Console screenshots for previews ──────────────────────────────────────
  const captureThumb = useCallback((assetId: string) => {
    const canvas = screenRef.current?.querySelector('canvas');
    if (!canvas || !canvas.width || !canvas.height) return;
    try {
      const w = 480;
      const off = document.createElement('canvas');
      off.width = w;
      off.height = Math.round((canvas.height / canvas.width) * w);
      off.getContext('2d')?.drawImage(canvas, 0, 0, off.width, off.height);
      const src = off.toDataURL('image/jpeg', 0.7);
      setThumbs((t) => {
        const next = { ...t, [assetId]: { src, at: Date.now() } };
        // keep the 40 most recent screens
        const trimmed = Object.fromEntries(Object.entries(next).sort((a, b) => b[1].at - a[1].at).slice(0, 40));
        writeStore(THUMBS_KEY, trimmed);
        return trimmed;
      });
    } catch {
      // a canvas that cannot be read simply has no preview
    }
  }, []);

  useEffect(() => {
    if (state !== 'connected' || !session) return;
    const id = session.id && selectedAsset?.id;
    if (!id) return;
    const first = setTimeout(() => captureThumb(id), 3000);
    const timer = setInterval(() => captureThumb(id), 15_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [state, session, selectedAsset?.id, captureThumb]);

  // ── Connection ─────────────────────────────────────────────────────────────
  const disconnect = useCallback(async () => {
    if (selectedAsset && state === 'connected') captureThumb(selectedAsset.id);
    rfbRef.current?.disconnect();
    rfbRef.current = null;
    if (session) {
      await apiDelete(`/kvm/sessions/${session.id}`).catch(() => undefined);
    }
    setSession(null);
    setState('idle');
    setNeedsPassword(false);
    setStatusText('');
  }, [session, selectedAsset, state, captureThumb]);

  useEffect(() => {
    return () => {
      rfbRef.current?.disconnect();
    };
  }, []);

  const connect = async (target: Asset | null = selectedAsset, vncPort = port) => {
    if (!target || !screenRef.current) return;
    setState('connecting');
    setStatusText('Opening KVM session…');
    try {
      const s = await apiPost<KvmSession>(`/kvm/assets/${target.id}/session`, { port: vncPort });
      setSession(s);
      const [{ default: RFBClass }, { initLogging }] = await Promise.all([
        import('@novnc/novnc/lib/rfb'),
        import('@novnc/novnc/lib/util/logging'),
      ]);
      // noVNC writes connection failures with console.error, which opens the Next.js dev
      // error overlay; the reason is already shown in the status bar below the console.
      initLogging('none');
      const rfb = new RFBClass(screenRef.current, `${wsBase()}${s.wsPath}`, {
        credentials: password ? { password } : undefined,
      });
      rfb.scaleViewport = true;
      rfb.resizeSession = false;
      rfb.background = '#000';
      rfb.addEventListener('connect', () => {
        setState('connected');
        setNeedsPassword(false);
        setStatusText(`Connected to ${s.host}:${s.port}`);
      });
      rfb.addEventListener('disconnect', (e: Event) => {
        const detail = (e as CustomEvent<{ clean: boolean }>).detail;
        rfbRef.current = null;
        setState(detail?.clean ? 'idle' : 'error');
        setStatusText(detail?.clean ? 'Disconnected' : `Connection to ${s.host}:${s.port} failed or was dropped`);
      });
      rfb.addEventListener('credentialsrequired', () => {
        setNeedsPassword(true);
        setStatusText('The BMC console asks for a VNC password');
      });
      rfb.addEventListener('securityfailure', (e: Event) => {
        const detail = (e as CustomEvent<{ status: number; reason?: string }>).detail;
        setState('error');
        setStatusText(`Security handshake failed: ${detail?.reason || `status ${detail?.status}`}`);
      });
      rfbRef.current = rfb;
      setStatusText(`Connecting to ${s.host}:${s.port}…`);
    } catch (err) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setState('error');
      setStatusText(msg || 'Could not open a KVM session');
      toast.error(msg || 'Could not open a KVM session');
    }
  };

  const submitPassword = () => {
    rfbRef.current?.sendCredentials({ password });
    setNeedsPassword(false);
    setStatusText('Authenticating…');
  };

  const selectAsset = (asset: Asset) => {
    if (selectedAsset?.id === asset.id) return;
    if (rfbRef.current) void disconnect();
    setSelectedAsset(asset);
    setPort(isDell(asset) ? 5901 : 5900);
    setState('idle');
    setStatusText('');
  };

  /** Double-click or Enter: open the console, like opening a file in Explorer. */
  const openAsset = (asset: Asset) => {
    const vncPort = isDell(asset) ? 5901 : 5900;
    if (selectedAsset?.id !== asset.id) {
      if (rfbRef.current) void disconnect();
      setSelectedAsset(asset);
      setPort(vncPort);
    }
    void connect(asset, selectedAsset?.id === asset.id ? port : vncPort);
  };

  // Opened from a server's page as /kvm?asset=<id>: preselect that server once the list loads
  const preselected = useRef(false);
  useEffect(() => {
    if (preselected.current || allAssets.length === 0) return;
    const wanted = new URLSearchParams(window.location.search).get('asset');
    const match = wanted ? allAssets.find((a) => a.id === wanted) : undefined;
    if (match) {
      preselected.current = true;
      selectAsset(match);
    }
  }, [allAssets]);

  const active = state === 'connecting' || state === 'connected';

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="flex h-full min-h-[34rem] flex-col gap-4">
      {/* Console view (kept mounted so noVNC can attach before "connected") */}
      <section className={`${active ? 'flex' : 'hidden'} min-h-0 flex-1 flex-col gap-3`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              onClick={() => void disconnect()}
              className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-accent"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Servers
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-semibold text-foreground">{selectedAsset?.hostname}</h1>
              <p className="truncate text-xs text-muted-foreground">{statusText}</p>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => rfbRef.current?.sendCtrlAltDel()}
              disabled={state !== 'connected'}
              className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-accent disabled:opacity-50"
            >
              <Keyboard className="h-3.5 w-3.5" /> Ctrl+Alt+Del
            </button>
            <button
              onClick={() => panelRef.current?.requestFullscreen?.()}
              className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-accent"
            >
              <Maximize2 className="h-3.5 w-3.5" /> Fullscreen
            </button>
            <button
              onClick={() => void disconnect()}
              className="flex items-center gap-1.5 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-500 hover:bg-red-500/20"
            >
              <Unlock className="h-3.5 w-3.5" /> Disconnect
            </button>
          </div>
        </div>
        <div ref={panelRef} className="relative min-h-[20rem] flex-1 overflow-hidden rounded-xl border border-border bg-black">
          <div ref={screenRef} className="absolute inset-0" />
          {state === 'connecting' && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/70 text-slate-300">
              <Loader2 className="h-6 w-6 animate-spin" />
              <p className="text-sm">{statusText}</p>
            </div>
          )}
          {needsPassword && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/70">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submitPassword();
                }}
                className="w-72 space-y-3 rounded-xl border border-border bg-card p-4"
              >
                <label htmlFor="kvm-vnc-password-prompt" className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <KeyRound className="h-4 w-4 text-primary" /> VNC password required
                </label>
                <input
                  id="kvm-vnc-password-prompt"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoFocus
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none"
                />
                <button type="submit" className="w-full rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">
                  Authenticate
                </button>
              </form>
            </div>
          )}
        </div>
      </section>

      {/* Server browser */}
      {!active && (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold text-foreground">KVM Console</h1>
              <p className="text-sm text-muted-foreground">Remote keyboard, video and mouse. Double-click a server to open its console.</p>
            </div>
            <Toolbar
              prefs={prefs}
              updatePrefs={updatePrefs}
              search={search}
              setSearch={setSearch}
              canConnect={!!selectedAsset}
              onConnect={() => void connect()}
            />
          </div>

          <div className="flex min-h-0 flex-1 gap-4">
            <section
              className="min-w-0 flex-1 overflow-y-auto rounded-xl border border-border bg-card p-3"
              aria-label="Servers"
              onClick={(e) => {
                if (e.target === e.currentTarget) setSelectedAsset(null);
              }}
            >
              {isLoading ? (
                <PageLoader />
              ) : allAssets.length === 0 ? (
                <EmptyState icon={Server} title="No servers yet" description="Add servers on the Assets page to open their consoles here." />
              ) : assets.length === 0 ? (
                <EmptyState icon={Search} title="Nothing matches" description="Change the search or turn on View → Show → Offline servers." />
              ) : (
                <ServerCollection
                  assets={assets}
                  view={prefs.view}
                  showAddress={prefs.showAddress}
                  thumbs={thumbs}
                  selectedId={selectedAsset?.id ?? null}
                  onSelect={selectAsset}
                  onOpen={openAsset}
                />
              )}
            </section>

            {prefs.pane !== 'none' && (
              <aside className="hidden w-80 shrink-0 overflow-y-auto rounded-xl border border-border bg-card lg:block" aria-label={prefs.pane === 'details' ? 'Details pane' : 'Preview pane'}>
                {!selectedAsset ? (
                  <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
                    {prefs.pane === 'details' ? <PanelRight className="h-6 w-6" /> : <Eye className="h-6 w-6" />}
                    Select a server to see its {prefs.pane === 'details' ? 'details' : 'screen'}.
                  </div>
                ) : prefs.pane === 'details' ? (
                  <DetailsPane
                    asset={selectedAsset}
                    port={port}
                    setPort={setPort}
                    password={password}
                    setPassword={setPassword}
                    error={state === 'error' ? statusText : ''}
                    onConnect={() => void connect()}
                  />
                ) : (
                  <PreviewPane asset={selectedAsset} thumb={thumbs[selectedAsset.id]} error={state === 'error' ? statusText : ''} onConnect={() => void connect()} />
                )}
              </aside>
            )}
          </div>

          {/* Status bar, like Explorer's */}
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              {assets.length} server{assets.length === 1 ? '' : 's'}
              {assets.length !== allAssets.length && ` of ${allAssets.length}`}
              {selectedAsset && ' · 1 selected'}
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
        </>
      )}
    </div>
  );
}

// ─── Toolbar: search, Sort, View ───────────────────────────────────────────

const menuCls = 'z-50 min-w-[14rem] rounded-lg border border-border bg-popover p-1 text-sm shadow-lg';
const itemCls =
  'relative flex cursor-pointer select-none items-center gap-2.5 rounded-md py-1.5 pl-8 pr-3 text-foreground outline-none data-[highlighted]:bg-accent';

function Toolbar({
  prefs,
  updatePrefs,
  search,
  setSearch,
  canConnect,
  onConnect,
}: {
  prefs: Prefs;
  updatePrefs: (p: Partial<Prefs>) => void;
  search: string;
  setSearch: (s: string) => void;
  canConnect: boolean;
  onConnect: () => void;
}) {
  const current = VIEWS.find((v) => v.key === prefs.view) ?? VIEWS[1];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <input
          id="kvm-search"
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
                  <DropdownMenu.ItemIndicator className="absolute left-2.5">
                    <span className="block h-1.5 w-1.5 rounded-full bg-foreground" />
                  </DropdownMenu.ItemIndicator>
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
                  <DropdownMenu.ItemIndicator className="absolute left-2.5">
                    <span className="block h-1.5 w-1.5 rounded-full bg-foreground" />
                  </DropdownMenu.ItemIndicator>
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
                  <DropdownMenu.ItemIndicator className="absolute left-2.5">
                    <span className="block h-1.5 w-1.5 rounded-full bg-foreground" />
                  </DropdownMenu.ItemIndicator>
                  <v.icon className={`${v.key === 'xl' ? 'h-4 w-4' : v.key === 'lg' ? 'h-3.5 w-3.5' : 'h-3.5 w-3.5'} text-muted-foreground`} />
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
                <DropdownMenu.ItemIndicator className="absolute left-2.5">
                  <span className="block h-1.5 w-1.5 rounded-full bg-foreground" />
                </DropdownMenu.ItemIndicator>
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

      <button
        onClick={onConnect}
        disabled={!canConnect}
        className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
      >
        <Lock className="h-3.5 w-3.5" /> Connect
      </button>
    </div>
  );
}

// ─── The eight views ───────────────────────────────────────────────────────

function ServerCollection({
  assets,
  view,
  showAddress,
  thumbs,
  selectedId,
  onSelect,
  onOpen,
}: {
  assets: Asset[];
  view: ViewMode;
  showAddress: boolean;
  thumbs: Record<string, Thumb>;
  selectedId: string | null;
  onSelect: (a: Asset) => void;
  onOpen: (a: Asset) => void;
}) {
  const itemProps = (a: Asset) => ({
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
  const sel = (a: Asset) =>
    selectedId === a.id ? 'bg-primary/10 ring-1 ring-primary/60' : 'hover:bg-accent/60';
  const addr = (a: Asset, cls = '') => (showAddress ? <span className={`truncate font-mono text-[11px] text-muted-foreground ${cls}`}>{bmcAddress(a)}</span> : null);
  const seen = (a: Asset) => (a.lastSeenAt ? formatDistanceToNow(new Date(a.lastSeenAt), { addSuffix: true }) : 'never');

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
      <div className={view === 'sm' ? 'grid gap-0.5' : 'gap-x-3'} style={view === 'sm' ? { gridTemplateColumns: 'repeat(auto-fill, minmax(12rem, 1fr))' } : { columnWidth: '15rem' }}>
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
                className={`cursor-default border-b border-border outline-none last:border-0 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${selectedId === a.id ? 'bg-primary/10' : 'hover:bg-accent/60'}`}
              >
                <td className="px-3 py-2">
                  <span className="flex items-center gap-2">
                    <Monitor className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="truncate font-medium text-foreground">{a.hostname}</span>
                  </span>
                </td>
                {showAddress && <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{bmcAddress(a)}</td>}
                <td className="px-3 py-2 text-muted-foreground">{[a.vendor, a.model].filter(Boolean).join(' ') || '—'}</td>
                <td className="px-3 py-2">
                  <span className="flex items-center gap-1.5 text-xs text-foreground">
                    <StatusDot status={a.status} />
                    {a.status.charAt(0) + a.status.slice(1).toLowerCase()}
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
              <span className="truncate text-xs text-muted-foreground">{[a.vendor, a.model].filter(Boolean).join(' ') || 'Server'}</span>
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
            <span className="truncate text-foreground">{[a.vendor, a.model].filter(Boolean).join(' ') || '—'}</span>
          </span>
          <span className="hidden w-32 shrink-0 flex-col text-xs md:flex">
            <span className="text-muted-foreground">Last seen</span>
            <span className="text-foreground">{seen(a)}</span>
          </span>
          <span className="flex w-20 shrink-0 items-center gap-1.5 text-xs text-foreground">
            <StatusDot status={a.status} />
            {a.status.charAt(0) + a.status.slice(1).toLowerCase()}
          </span>
        </button>
      ))}
    </div>
  );
}

// ─── Panes ─────────────────────────────────────────────────────────────────

function Field({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-3 py-1.5 text-xs">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className={`min-w-0 truncate text-right text-foreground ${mono ? 'font-mono' : ''}`}>{value}</dd>
    </div>
  );
}

function DetailsPane({
  asset,
  port,
  setPort,
  password,
  setPassword,
  error,
  onConnect,
}: {
  asset: Asset;
  port: number;
  setPort: (n: number) => void;
  password: string;
  setPassword: (s: string) => void;
  error: string;
  onConnect: () => void;
}) {
  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted">
          <Monitor className="h-5 w-5 text-muted-foreground" />
        </div>
        <div className="min-w-0">
          <h2 className="truncate font-semibold text-foreground">{asset.hostname}</h2>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <StatusDot status={asset.status} />
            {asset.status.charAt(0) + asset.status.slice(1).toLowerCase()}
          </p>
        </div>
      </div>

      <dl className="divide-y divide-border rounded-lg border border-border px-3">
        <Field label="BMC address" value={bmcAddress(asset)} mono />
        {asset.ipmiAddress && asset.ipAddress !== asset.ipmiAddress && <Field label="Host IP" value={asset.ipAddress} mono />}
        <Field label="Vendor" value={asset.vendor || '—'} />
        <Field label="Model" value={asset.model || '—'} />
        <Field label="Last seen" value={asset.lastSeenAt ? formatDistanceToNow(new Date(asset.lastSeenAt), { addSuffix: true }) : 'never'} />
      </dl>

      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="text-xs font-medium text-muted-foreground">VNC port</span>
          <input
            id="kvm-vnc-port"
            type="number"
            value={port}
            onChange={(e) => setPort(Number(e.target.value) || 5900)}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none"
          />
        </label>
        <label className="space-y-1">
          <span className="text-xs font-medium text-muted-foreground">VNC password</span>
          <input
            id="kvm-vnc-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="off"
            placeholder="optional"
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none"
          />
        </label>
      </div>

      {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">{error}</p>}
      {isDell(asset) && (
        <p className="rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
          Dell iDRAC: turn on <span className="font-medium text-foreground">iDRAC Settings → Services → VNC Server</span> (port 5901) and set a VNC
          password there, or use the iDRAC console.
        </p>
      )}

      <div className="space-y-2">
        <button onClick={onConnect} className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:opacity-90">
          <Lock className="h-4 w-4" /> Connect to KVM
        </button>
        <a
          href={bmcWebUrl(asset)}
          target="_blank"
          rel="noopener noreferrer"
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-foreground hover:bg-accent"
        >
          <ExternalLink className="h-4 w-4" /> Open BMC web console
        </a>
      </div>
    </div>
  );
}

function PreviewPane({ asset, thumb, error, onConnect }: { asset: Asset; thumb?: Thumb; error: string; onConnect: () => void }) {
  return (
    <div className="space-y-3 p-4">
      <div className="overflow-hidden rounded-lg border border-border bg-slate-900">
        {thumb ? (
          <img src={thumb.src} alt={`Last console screen of ${asset.hostname}`} className="aspect-video w-full object-contain" />
        ) : (
          <div className="flex aspect-video flex-col items-center justify-center gap-2 px-4 text-center text-xs text-slate-400">
            <ImageOff className="h-6 w-6" />
            No preview yet. The screen is captured while you are connected.
          </div>
        )}
      </div>
      <div>
        <h2 className="truncate font-semibold text-foreground">{asset.hostname}</h2>
        <p className="text-xs text-muted-foreground">
          {thumb ? `Screen captured ${formatDistanceToNow(new Date(thumb.at), { addSuffix: true })}` : `${bmcAddress(asset)} · ${asset.status.toLowerCase()}`}
        </p>
      </div>
      {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">{error}</p>}
      <button onClick={onConnect} className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:opacity-90">
        <Lock className="h-4 w-4" /> Connect to KVM
      </button>
    </div>
  );
}
