'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import type RFB from '@novnc/novnc/lib/rfb';
import { Maximize2, Keyboard, Lock, Unlock, Loader2, KeyRound, ArrowLeft, ImageOff } from 'lucide-react';
import { OpenBmcConsoleButton } from '@/components/servers/open-bmc-console';
import { apiGet, apiPost, apiDelete } from '@/lib/api';
import {
  ServerBrowser,
  PaneField,
  PaneHeader,
  THUMBS_KEY,
  bmcAddress,
  readStore,
  writeStore,
  type BrowserAsset,
  type Thumb,
} from '@/components/servers/server-browser';

interface KvmSession {
  id: string;
  token: string;
  host: string;
  port: number;
  wsPath: string;
  expiresAt: string;
}

type ConnState = 'idle' | 'connecting' | 'connected' | 'error';

/** Dell iDRAC: its optional VNC server listens on 5901 by default and is off out of the box. */
function isDell(a: BrowserAsset): boolean {
  return /dell|idrac/i.test(`${a.vendor ?? ''} ${a.model ?? ''} ${a.assetType ?? ''}`);
}

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
// Relative API URL (behind nginx) means the WebSocket lives on the page's own origin.
function wsBase(): string {
  const origin = API_URL.replace(/\/api\/v1\/?$/, '') || window.location.origin;
  return origin.replace(/^http/, 'ws');
}

export default function KvmPage() {
  const [thumbs, setThumbs] = useState<Record<string, Thumb>>({});
  const [selectedAsset, setSelectedAsset] = useState<BrowserAsset | null>(null);
  const [port, setPort] = useState(5900);
  const [state, setState] = useState<ConnState>('idle');
  const [statusText, setStatusText] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const [password, setPassword] = useState('');
  // Offer only Hextile/Raw: older BMC VNC servers (Dell iDRAC7) accept the handshake but send no video
  // when a client lists modern encodings (Tight, ZRLE, Fence, ContinuousUpdates ...)
  const [compat, setCompat] = useState(false);
  const [session, setSession] = useState<KvmSession | null>(null);

  const panelRef = useRef<HTMLDivElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const rfbRef = useRef<RFB | null>(null);

  useEffect(() => setThumbs(readStore<Record<string, Thumb>>(THUMBS_KEY, {})), []);

  const { data: assetsData, isLoading } = useQuery({
    queryKey: ['kvm-assets'],
    queryFn: () => apiGet<{ items: BrowserAsset[] }>('/assets', { limit: 100 }),
    staleTime: 30_000,
  });
  const allAssets = useMemo(() => assetsData?.items ?? [], [assetsData]);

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
    if (state !== 'connected' || !session || !selectedAsset) return;
    const id = selectedAsset.id;
    const first = setTimeout(() => captureThumb(id), 3000);
    const timer = setInterval(() => captureThumb(id), 15_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [state, session, selectedAsset, captureThumb]);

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

  const connect = async (target: BrowserAsset | null = selectedAsset, vncPort = port, compatMode = compat) => {
    if (!target || !screenRef.current) return;
    setState('connecting');
    setStatusText('Opening KVM session…');
    try {
      const s = await apiPost<KvmSession>(`/kvm/assets/${target.id}/session`, { port: vncPort });
      setSession(s);
      const [{ default: RFBClass }, { initLogging }, { encodings }] = await Promise.all([
        import('@novnc/novnc/lib/rfb'),
        import('@novnc/novnc/lib/util/logging'),
        import('@novnc/novnc/lib/encodings'),
      ]);
      // noVNC writes connection failures with console.error, which opens the Next.js dev
      // error overlay; the reason is already shown in the status bar below the console.
      initLogging('none');
      const rfb = new RFBClass(screenRef.current, `${wsBase()}${s.wsPath}`, {
        credentials: password ? { password } : undefined,
      });
      if (compatMode) {
        const r = rfb as unknown as { _sendEncodings: () => void; _sock: unknown };
        const messages = (RFBClass as unknown as { messages: { clientEncodings: (sock: unknown, encs: number[]) => void } }).messages;
        r._sendEncodings = function (this: { _sock: unknown }) {
          messages.clientEncodings(this._sock, [encodings.encodingHextile, encodings.encodingRaw, encodings.pseudoEncodingDesktopSize]);
        };
      }
      // Notice whether any picture arrives: some BMCs (Dell iDRAC7/8) answer the full encoding list with no video
      let gotFrame = false;
      let autoRetry = false;
      const watched = rfb as unknown as { _framebufferUpdate: () => unknown };
      const original = watched._framebufferUpdate.bind(rfb);
      watched._framebufferUpdate = () => {
        gotFrame = true;
        return original();
      };
      rfb.scaleViewport = true;
      rfb.resizeSession = false;
      rfb.background = '#000';
      rfb.addEventListener('connect', () => {
        setState('connected');
        setNeedsPassword(false);
        if (!compatMode) {
          setTimeout(() => {
            if (gotFrame || rfbRef.current !== rfb) return;
            autoRetry = true;
            setStatusText('No picture from the BMC; reconnecting in compatibility mode…');
            setCompat(true);
            rfb.disconnect();
            // Give the BMC a moment to free its single VNC session
            setTimeout(() => void connect(target, vncPort, true), 3000);
          }, 8000);
        }
        // Screen size the BMC announced: 0×0 or a tiny size usually means it has no video from the server
        const fb = rfb as unknown as { _fbWidth?: number; _fbHeight?: number };
        setStatusText(`Connected to ${s.host}:${s.port}${fb._fbWidth ? ` · screen ${fb._fbWidth}×${fb._fbHeight}` : ''}`);
      });
      let refusal: string | null = null; // the BMC's own reason, kept when the disconnect follows
      rfb.addEventListener('disconnect', (e: Event) => {
        const detail = (e as CustomEvent<{ clean: boolean }>).detail;
        rfbRef.current = null;
        if (autoRetry) return;
        if (refusal) {
          setState('error');
          setStatusText(refusal);
          return;
        }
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
        refusal = `The BMC refused the console: ${detail?.reason || `status ${detail?.status}`}${/session|busy|use|max/i.test(detail?.reason ?? '') ? ' (its single VNC session is still taken; wait a minute or close other consoles, then connect again)' : ''}`;
        setStatusText(refusal);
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

  const selectAsset = (asset: BrowserAsset | null) => {
    if (!asset) {
      setSelectedAsset(null);
      return;
    }
    if (selectedAsset?.id === asset.id) return;
    if (rfbRef.current) void disconnect();
    setSelectedAsset(asset);
    setPort(isDell(asset) ? 5901 : 5900);
    setCompat(isDell(asset));
    setState('idle');
    setStatusText('');
  };

  /** Double-click or Enter: open the console, like opening a file in Explorer. */
  const openAsset = (asset: BrowserAsset) => {
    const vncPort = isDell(asset) ? 5901 : 5900;
    if (selectedAsset?.id !== asset.id) {
      if (rfbRef.current) void disconnect();
      setSelectedAsset(asset);
      setPort(vncPort);
      setCompat(isDell(asset));
    }
    void connect(asset, selectedAsset?.id === asset.id ? port : vncPort, selectedAsset?.id === asset.id ? compat : isDell(asset));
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
  const error = state === 'error' ? statusText : '';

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

      {!active && (
        <ServerBrowser
          title="KVM Console"
          subtitle="Remote keyboard, video and mouse. Double-click a server to open its console."
          prefsKey="ironwatch.kvm.prefs"
          assets={allAssets}
          isLoading={isLoading}
          emptyTitle="No servers yet"
          emptyDescription="Add servers on the Assets page to open their consoles here."
          selected={selectedAsset}
          onSelect={selectAsset}
          onOpen={openAsset}
          thumbs={thumbs}
          previewHint="Select a server to see its last console screen."
          actions={
            <button
              onClick={() => void connect()}
              disabled={!selectedAsset}
              className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              <Lock className="h-3.5 w-3.5" /> Connect
            </button>
          }
          renderDetails={(asset) => (
            <DetailsPane
              asset={asset}
              port={port}
              setPort={setPort}
              password={password}
              setPassword={setPassword}
              compat={compat}
              setCompat={setCompat}
              error={error}
              onConnect={() => void connect()}
            />
          )}
          renderPreview={(asset) => <PreviewPane asset={asset} thumb={thumbs[asset.id]} error={error} onConnect={() => void connect()} />}
        />
      )}
    </div>
  );
}

// ─── Panes ─────────────────────────────────────────────────────────────────

function DetailsPane({
  asset,
  port,
  setPort,
  password,
  setPassword,
  compat,
  setCompat,
  error,
  onConnect,
}: {
  asset: BrowserAsset;
  port: number;
  setPort: (n: number) => void;
  password: string;
  setPassword: (s: string) => void;
  compat: boolean;
  setCompat: (v: boolean) => void;
  error: string;
  onConnect: () => void;
}) {
  return (
    <div className="space-y-4 p-4">
      <PaneHeader asset={asset} />

      <dl className="divide-y divide-border rounded-lg border border-border px-3">
        <PaneField label="BMC address" value={bmcAddress(asset)} mono />
        {asset.ipmiAddress && asset.ipAddress !== asset.ipmiAddress && <PaneField label="Host IP" value={asset.ipAddress} mono />}
        <PaneField label="Vendor" value={asset.vendor || '—'} />
        <PaneField label="Model" value={asset.model || '—'} />
        <PaneField label="Last seen" value={asset.lastSeenAt ? formatDistanceToNow(new Date(asset.lastSeenAt), { addSuffix: true }) : 'never'} />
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

      <label htmlFor="kvm-compat" className="flex items-start gap-2 text-xs text-muted-foreground">
        <input id="kvm-compat" type="checkbox" checked={compat} onChange={(e) => setCompat(e.target.checked)} className="mt-0.5 accent-primary" />
        <span>
          <span className="font-medium text-foreground">Compatibility mode</span> for older BMCs (Dell iDRAC7/8): use this when the console connects but stays black.
        </span>
      </label>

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
        <OpenBmcConsoleButton
          assetId={asset.id}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-foreground hover:bg-accent disabled:opacity-60"
        />
      </div>
    </div>
  );
}

function PreviewPane({ asset, thumb, error, onConnect }: { asset: BrowserAsset; thumb?: Thumb; error: string; onConnect: () => void }) {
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
