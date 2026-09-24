'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiGet, apiPost, apiDelete } from '@/lib/api';
import { EmptyState } from '@/components/ui/empty-state';
import { PageLoader } from '@/components/ui/loading-spinner';
import { toast } from 'sonner';
import type RFB from '@novnc/novnc/lib/rfb';
import {
  Monitor,
  Server,
  ChevronRight,
  Maximize2,
  Keyboard,
  Mouse,
  Lock,
  Unlock,
  ScreenShare,
  Loader2,
  KeyRound,
  ExternalLink,
} from 'lucide-react';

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

/** Dell iDRAC: its optional VNC server listens on 5901 by default and is off out of the box. */
function isDell(a: Asset): boolean {
  return /dell|idrac/i.test(`${a.vendor ?? ''} ${a.model ?? ''} ${a.assetType ?? ''}`);
}

/** The BMC's own web UI, which has its own HTML5 console (iDRAC, iLO, XClarity, OpenBMC). */
function bmcWebUrl(a: Asset): string {
  return a.managementUrl || `https://${a.ipmiAddress || a.ipAddress}`;
}

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
// Relative API URL (behind nginx) means the WebSocket lives on the page's own origin.
function wsBase(): string {
  const origin = API_URL.replace(/\/api\/v1\/?$/, '') || window.location.origin;
  return origin.replace(/^http/, 'ws');
}

export default function KvmPage() {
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

  const { data: assetsData, isLoading } = useQuery({
    queryKey: ['kvm-assets'],
    queryFn: () => apiGet<{ items: Asset[] }>('/assets', { limit: 100 }),
    staleTime: 30_000,
  });
  const assets = assetsData?.items ?? [];

  const disconnect = useCallback(async () => {
    rfbRef.current?.disconnect();
    rfbRef.current = null;
    if (session) {
      await apiDelete(`/kvm/sessions/${session.id}`).catch(() => undefined);
    }
    setSession(null);
    setState('idle');
    setNeedsPassword(false);
    setStatusText('');
  }, [session]);

  useEffect(() => {
    return () => {
      rfbRef.current?.disconnect();
    };
  }, []);

  const connect = async () => {
    if (!selectedAsset || !screenRef.current) return;
    setState('connecting');
    setStatusText('Opening KVM session…');
    try {
      const s = await apiPost<KvmSession>(`/kvm/assets/${selectedAsset.id}/session`, { port });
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
    if (rfbRef.current) void disconnect();
    setSelectedAsset(asset);
    setPort(isDell(asset) ? 5901 : 5900);
    setState('idle');
    setStatusText('');
  };

  // Opened from a server's page as /kvm?asset=<id>: preselect that server once the list loads
  const preselected = useRef(false);
  useEffect(() => {
    if (preselected.current || assets.length === 0) return;
    const wanted = new URLSearchParams(window.location.search).get('asset');
    const match = wanted ? assets.find((a) => a.id === wanted) : undefined;
    if (match) {
      preselected.current = true;
      selectAsset(match);
    }
  }, [assets]);

  const active = state === 'connecting' || state === 'connected';

  return (
    <div className="flex h-full gap-5">
      {/* Asset list */}
      <div className="w-72 shrink-0 space-y-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">KVM Console</h1>
          <p className="text-sm text-muted-foreground">Remote keyboard, video & mouse</p>
        </div>

        {isLoading ? (
          <PageLoader />
        ) : assets.length === 0 ? (
          <EmptyState icon={Server} title="No servers found" description="Add assets to connect via KVM." />
        ) : (
          <div className="space-y-1.5">
            {assets.map((asset) => (
              <button
                key={asset.id}
                onClick={() => selectAsset(asset)}
                className={`w-full rounded-xl border p-3 text-left transition-colors ${
                  selectedAsset?.id === asset.id ? 'border-primary bg-primary/5' : 'border-border bg-card hover:bg-accent/40'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className={`h-2 w-2 shrink-0 rounded-full ${asset.status === 'ONLINE' ? 'bg-green-500' : 'bg-slate-400'}`} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">{asset.hostname}</p>
                      <p className="truncate text-xs text-muted-foreground">{asset.ipmiAddress || asset.ipAddress}</p>
                    </div>
                  </div>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Console panel */}
      <div className="min-w-0 flex-1">
        {!selectedAsset ? (
          <div className="flex h-full items-center justify-center">
            <EmptyState icon={Monitor} title="Select a server" description="Choose a server to start a KVM console session." />
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-foreground">{selectedAsset.hostname}</h2>
                <p className="text-sm text-muted-foreground">
                  {selectedAsset.vendor} {selectedAsset.model} · {selectedAsset.ipmiAddress || selectedAsset.ipAddress}
                </p>
              </div>
              {active && (
                <div className="flex gap-2">
                  <button
                    onClick={() => rfbRef.current?.sendCtrlAltDel()}
                    disabled={state !== 'connected'}
                    className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-accent disabled:opacity-50"
                  >
                    <Keyboard className="h-3.5 w-3.5" />
                    Ctrl+Alt+Del
                  </button>
                  <button
                    onClick={() => panelRef.current?.requestFullscreen?.()}
                    className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-accent"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                    Fullscreen
                  </button>
                  <button
                    onClick={() => void disconnect()}
                    className="flex items-center gap-1.5 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-500 hover:bg-red-500/20"
                  >
                    <Unlock className="h-3.5 w-3.5" />
                    Disconnect
                  </button>
                </div>
              )}
            </div>

            {!active && (
              <div className="rounded-xl border border-border bg-card p-8">
                <div className="mx-auto max-w-sm text-center">
                  <div className="mb-4 flex justify-center">
                    <div className="rounded-full bg-muted p-5">
                      <ScreenShare className="h-10 w-10 text-muted-foreground" />
                    </div>
                  </div>
                  <h3 className="mb-2 text-base font-semibold text-foreground">Start KVM Session</h3>
                  <p className="mb-5 text-sm text-muted-foreground">
                    Opens an HTML5 (noVNC) console to {selectedAsset.hostname} through the Webyne IronWatch proxy — no client software needed.
                  </p>

                  <div className="mb-5 grid grid-cols-3 gap-3">
                    {[
                      { icon: Keyboard, label: 'Keyboard' },
                      { icon: Monitor, label: 'Video' },
                      { icon: Mouse, label: 'Mouse' },
                    ].map(({ icon: Icon, label }) => (
                      <div key={label} className="rounded-lg border border-border p-3 text-center">
                        <Icon className="mx-auto mb-1.5 h-5 w-5 text-primary" />
                        <p className="text-xs text-muted-foreground">{label}</p>
                      </div>
                    ))}
                  </div>

                  <div className="mb-4 grid grid-cols-2 gap-3 text-left">
                    <label className="space-y-1">
                      <span className="text-xs font-medium text-muted-foreground">VNC port</span>
                      <input
                        type="number"
                        value={port}
                        onChange={(e) => setPort(Number(e.target.value) || 5900)}
                        className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-xs font-medium text-muted-foreground">VNC password (optional)</span>
                      <input
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        autoComplete="off"
                        className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none"
                      />
                    </label>
                  </div>

                  {state === 'error' && statusText && (
                    <p className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-left text-xs text-red-500">{statusText}</p>
                  )}
                  {isDell(selectedAsset) && (
                    <p className="mb-4 rounded-lg bg-muted/60 px-3 py-2 text-left text-xs text-muted-foreground">
                      Dell iDRAC: turn on <span className="font-medium text-foreground">iDRAC Settings → Services → VNC Server</span> (port 5901) and
                      set a VNC password there. Until then, use the iDRAC console below.
                    </p>
                  )}

                  <button
                    onClick={() => void connect()}
                    className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:opacity-90"
                  >
                    <Lock className="h-4 w-4" />
                    Connect to KVM
                  </button>
                  <a
                    href={bmcWebUrl(selectedAsset)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-foreground hover:bg-accent"
                  >
                    <ExternalLink className="h-4 w-4" />
                    Open BMC web console
                  </a>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Opens {bmcWebUrl(selectedAsset)} in a new tab. iDRAC, iLO and XClarity have their own HTML5 console there.
                  </p>
                </div>
              </div>
            )}

            {/* The noVNC canvas mounts here; kept in the DOM so RFB can attach before "connected" */}
            <div
              ref={panelRef}
              className={`relative overflow-hidden rounded-xl border border-border bg-black ${active ? '' : 'hidden'}`}
              style={{ aspectRatio: '16/9' }}
            >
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
                    onSubmit={(e) => { e.preventDefault(); submitPassword(); }}
                    className="w-72 space-y-3 rounded-xl border border-border bg-card p-4"
                  >
                    <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                      <KeyRound className="h-4 w-4 text-primary" /> VNC password required
                    </div>
                    <input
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

            {active && statusText && (
              <p className="text-xs text-muted-foreground">{statusText}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
