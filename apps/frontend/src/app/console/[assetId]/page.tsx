'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { AxiosError } from 'axios';
import { ClipboardPaste, Clock, Keyboard, KeyRound, Loader2, Maximize, Monitor, Power, X } from 'lucide-react';
import { apiDelete, apiGet, apiPost } from '@/lib/api';
import { android } from '@/lib/android';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
const wsBase = () => (API_URL.replace(/\/api\/v1\/?$/, '') || window.location.origin).replace(/^http/, 'ws');

interface Opened {
  mode: 'vnc' | 'browser';
  sessionId: string;
  wsPath: string;
  endsAt: string;
  server: string | null;
  bmc: string;
  vendor: string;
  vendorLabel: string;
  compat?: boolean;
  hasPassword?: boolean;
  progress?: Progress;
}
interface Progress {
  step: 'signing-in' | 'opening' | 'ready' | 'manual';
  message: string;
  hint: string;
}

type RfbLike = {
  disconnect: () => void;
  clipboardPasteFrom: (text: string) => void;
  sendCtrlAltDel: () => void;
  sendCredentials: (c: { password: string }) => void;
  focus: () => void;
  scaleViewport: boolean;
  resizeSession: boolean;
  background: string;
  addEventListener: (e: string, f: (ev: Event) => void) => void;
};

const reason = (err: unknown) => {
  const d = err instanceof AxiosError ? (err.response?.data as { message?: string | string[] } | undefined) : undefined;
  return (Array.isArray(d?.message) ? d?.message[0] : d?.message) ?? (err instanceof Error ? err.message : 'Could not open the console');
};
const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * Console: the server's screen, full page. IronWatch picks the way in: its own VNC console when the BMC has one
 * (Dell iDRAC), otherwise the BMC's HTML5 console opened in an IronWatch browser, signed in with the server's saved
 * login and streamed here. Works on phones too (the Android app keeps the screen on).
 */
export default function ConsolePage() {
  const { assetId } = useParams<{ assetId: string }>();
  const screenRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const rfbRef = useRef<RfbLike | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [state, setState] = useState<'opening' | 'connected' | 'closed' | 'error'>('opening');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('Opening the console…');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [hintDismissed, setHintDismissed] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [paste, setPaste] = useState('');
  const [showPaste, setShowPaste] = useState(false);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [password, setPassword] = useState('');

  const connectVnc = useCallback(async (s: Opened, compat: boolean, pw?: string) => {
    const [{ default: RFB }, { initLogging }, { encodings }] = await Promise.all([
      import('@novnc/novnc/lib/rfb'),
      import('@novnc/novnc/lib/util/logging'),
      import('@novnc/novnc/lib/encodings'),
    ]);
    initLogging('none');
    if (!screenRef.current) return;
    screenRef.current.innerHTML = '';
    const rfb = new RFB(screenRef.current, `${wsBase()}${s.wsPath}`, { credentials: pw ? { password: pw } : undefined }) as unknown as RfbLike;
    if (compat) {
      // Older BMCs (Dell iDRAC7/8) send no picture when a client lists modern encodings: offer Hextile/Raw only
      const r = rfb as unknown as { _sendEncodings: () => void };
      const messages = (RFB as unknown as { messages: { clientEncodings: (sock: unknown, encs: number[]) => void } }).messages;
      r._sendEncodings = function (this: { _sock: unknown }) {
        messages.clientEncodings(this._sock, [encodings.encodingHextile, encodings.encodingRaw, encodings.pseudoEncodingDesktopSize]);
      };
    }
    let gotFrame = false;
    let retrying = false;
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
      setStatus(`Connected to ${s.bmc}`);
      rfb.focus();
      if (!compat) {
        setTimeout(() => {
          if (gotFrame || rfbRef.current !== rfb) return;
          retrying = true;
          setStatus('No picture from the BMC; reconnecting in compatibility mode…');
          rfb.disconnect();
          setTimeout(() => void connectVnc(s, true, pw), 3000);
        }, 8000);
      }
    });
    let refusal: string | null = null;
    rfb.addEventListener('securityfailure', (e: Event) => {
      const d = (e as CustomEvent<{ status: number; reason?: string }>).detail;
      refusal = `The BMC refused the console: ${d?.reason || `status ${d?.status}`}${/session|busy|use|max/i.test(d?.reason ?? '') ? ' (its single VNC session is still taken; wait a minute, then open again)' : ''}`;
    });
    rfb.addEventListener('credentialsrequired', () => {
      setNeedsPassword(true);
      setStatus('The BMC asks for its VNC password');
    });
    rfb.addEventListener('disconnect', (e: Event) => {
      const clean = (e as CustomEvent<{ clean: boolean }>).detail?.clean;
      rfbRef.current = null;
      if (retrying) return;
      if (refusal) {
        setError(refusal);
        setState('error');
      } else setState((st) => (st === 'error' ? st : clean ? 'closed' : 'error'));
      if (!clean && !refusal) setError(`The connection to ${s.bmc} dropped`);
    });
    rfbRef.current = rfb;
  }, []);

  const open = useCallback(async () => {
    setState('opening');
    setError('');
    setProgress(null);
    setHintDismissed(false);
    setStatus('Opening the console…');
    try {
      const s = await apiPost<Opened>(`/console/assets/${assetId}/session`, undefined, { timeout: 60_000 });
      setOpened(s);
      if (s.mode === 'vnc') {
        setStatus(`Connecting to ${s.bmc}…`);
        await connectVnc(s, !!s.compat);
        return;
      }
      setProgress(s.progress ?? null);
      const { default: RFB } = await import('@novnc/novnc/lib/rfb');
      if (!screenRef.current) return;
      screenRef.current.innerHTML = '';
      const rfb = new RFB(screenRef.current, `${wsBase()}${s.wsPath}`) as unknown as RfbLike;
      rfb.scaleViewport = true;
      rfb.resizeSession = false;
      rfb.background = '#000';
      rfb.addEventListener('connect', () => {
        setState('connected');
        rfb.focus();
      });
      rfb.addEventListener('disconnect', () => {
        rfbRef.current = null;
        setState((st) => (st === 'error' ? st : 'closed'));
      });
      rfbRef.current = rfb;
    } catch (e) {
      setState('error');
      setError(reason(e));
    }
  }, [assetId, connectVnc]);

  useEffect(() => {
    void open();
    const t = setInterval(() => setNow(Date.now()), 1000);
    android()?.keepAwake?.(true);
    return () => {
      clearInterval(t);
      rfbRef.current?.disconnect();
      android()?.keepAwake?.(false);
    };
  }, [open]);

  // A browser console: follow the sign-in and viewer steps until the screen is there
  useEffect(() => {
    if (!opened || opened.mode !== 'browser' || !progress || progress.step === 'ready' || progress.step === 'manual') return;
    const t = setInterval(async () => {
      const p = await apiGet<Progress>(`/console/sessions/${opened.sessionId}/progress`).catch(() => null);
      if (p) setProgress(p);
    }, 2000);
    return () => clearInterval(t);
  }, [opened, progress]);

  const end = async () => {
    rfbRef.current?.disconnect();
    if (opened) await apiDelete(`/console/sessions/${opened.sessionId}`).catch(() => undefined);
    setState('closed');
  };

  const left = opened?.mode === 'browser' ? new Date(opened.endsAt).getTime() - now : null;
  const busy = opened?.mode === 'browser' && state === 'connected' && progress && progress.step !== 'ready' && progress.step !== 'manual';
  const title = opened?.server ?? 'Server';

  return (
    <div className="dark flex h-[100dvh] flex-col bg-[#050a18] text-slate-100">
      <header className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary">
            <Monitor className="h-4 w-4 text-primary-foreground" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-[0.18em] text-slate-400">Console{opened ? ` · ${opened.vendorLabel}` : ''}</p>
            <h1 className="truncate text-sm font-semibold">
              {title} <span className="hidden font-mono text-xs font-normal text-slate-400 sm:inline">{opened?.bmc}</span>
            </h1>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {left !== null && state === 'connected' && (
            <span className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold tabular-nums ${left < 120_000 ? 'bg-red-500/15 text-red-300' : 'bg-white/10'}`}>
              <Clock className="h-3.5 w-3.5" /> {mmss(left)}
            </span>
          )}
          {state === 'connected' && opened?.mode === 'vnc' && (
            <button onClick={() => rfbRef.current?.sendCtrlAltDel()} className="rounded-lg border border-white/15 p-2 text-xs hover:bg-white/10" title="Send Ctrl+Alt+Del" aria-label="Send Ctrl+Alt+Del">
              <Keyboard className="h-4 w-4" />
            </button>
          )}
          {state === 'connected' && opened?.mode === 'browser' && (
            <button onClick={() => setShowPaste((v) => !v)} className="rounded-lg border border-white/15 p-2 text-xs hover:bg-white/10" title="Paste text into the console" aria-label="Paste text">
              <ClipboardPaste className="h-4 w-4" />
            </button>
          )}
          {state === 'connected' && (
            <button onClick={() => void (panelRef.current ?? document.documentElement).requestFullscreen?.()} className="rounded-lg border border-white/15 p-2 text-xs hover:bg-white/10" title="Full screen" aria-label="Full screen">
              <Maximize className="h-4 w-4" />
            </button>
          )}
          {(state === 'connected' || state === 'opening') && (
            <button onClick={() => void end()} className="inline-flex items-center gap-1.5 rounded-lg bg-red-500/90 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-500">
              <Power className="h-3.5 w-3.5" /> End
            </button>
          )}
        </div>
      </header>

      {progress?.step === 'manual' && state === 'connected' && !hintDismissed && (
        <div className="flex items-start gap-2 border-b border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <span className="flex-1">{progress.message}</span>
          <button onClick={() => setHintDismissed(true)} aria-label="Hide" className="rounded p-0.5 hover:bg-white/10">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {showPaste && state === 'connected' && (
        <div className="flex flex-wrap items-center gap-2 border-b border-white/10 bg-white/5 px-3 py-2 text-xs">
          <input
            id="console-paste"
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder="Text to paste into the console (e.g. a long command)"
            className="min-w-0 flex-1 rounded-md border border-white/15 bg-black/40 px-2 py-1.5 text-slate-100"
          />
          <button
            onClick={() => {
              rfbRef.current?.clipboardPasteFrom(paste);
              setPaste('');
              setShowPaste(false);
              rfbRef.current?.focus();
            }}
            className="rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground"
          >
            Send, then press Ctrl+V in the console
          </button>
        </div>
      )}

      <div ref={panelRef} className="relative flex-1 overflow-hidden bg-black">
        <div ref={screenRef} className="h-full w-full" />
        {busy && (
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-center gap-2 bg-black/60 px-3 py-2 text-xs text-slate-200">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" /> {progress?.message}
          </div>
        )}
        {needsPassword && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/70 p-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                rfbRef.current?.sendCredentials({ password });
                setNeedsPassword(false);
                setStatus('Authenticating…');
              }}
              className="w-full max-w-xs space-y-3 rounded-xl border border-white/15 bg-[#0b1225] p-4"
            >
              <label htmlFor="console-vnc-password" className="flex items-center gap-2 text-sm font-medium">
                <KeyRound className="h-4 w-4 text-primary" /> VNC password
              </label>
              <input id="console-vnc-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus className="w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm" />
              <p className="text-xs text-slate-400">Save it under Credentials → VNC on the server and this step disappears.</p>
              <button type="submit" className="w-full rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">
                Connect
              </button>
            </form>
          </div>
        )}
        {state !== 'connected' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
            {state === 'opening' && (
              <>
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                <p className="text-sm text-slate-300">{status}</p>
              </>
            )}
            {state === 'error' && (
              <>
                <Monitor className="h-8 w-8 text-red-400" />
                <p className="max-w-md text-sm text-red-300">{error}</p>
                <button onClick={() => void open()} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
                  Try again
                </button>
              </>
            )}
            {state === 'closed' && (
              <>
                <Monitor className="h-8 w-8 text-slate-400" />
                <p className="text-sm text-slate-300">The console is closed.{opened?.mode === 'browser' ? ' The browser was wiped: nothing from this session is kept.' : ''}</p>
                <button onClick={() => void open()} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
                  Open again
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
