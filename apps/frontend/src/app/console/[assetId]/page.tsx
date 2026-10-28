'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { AxiosError } from 'axios';
import { ClipboardPaste, Clock, Loader2, Maximize, Monitor, Power, ShieldCheck } from 'lucide-react';
import { apiDelete, apiPost } from '@/lib/api';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
const wsBase = () => (API_URL.replace(/\/api\/v1\/?$/, '') || window.location.origin).replace(/^http/, 'ws');

type RfbLike = {
  disconnect: () => void;
  clipboardPasteFrom: (text: string) => void;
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
 * Universal console: the server's own BMC web page (iDRAC, iLO, XClarity, Supermicro, Gigabyte / AMI…) in an
 * IronWatch browser, streamed here. Sign in to the BMC and open its console as you would on site.
 */
export default function UniversalConsolePage() {
  const { assetId } = useParams<{ assetId: string }>();
  const screenRef = useRef<HTMLDivElement>(null);
  const rfbRef = useRef<RfbLike | null>(null);
  const sessionRef = useRef<string | null>(null);
  const [state, setState] = useState<'opening' | 'connected' | 'closed' | 'error'>('opening');
  const [error, setError] = useState('');
  const [info, setInfo] = useState<{ server: string | null; bmc: string; endsAt: number; autoSignIn: boolean; openedAt: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [paste, setPaste] = useState('');
  const [showPaste, setShowPaste] = useState(false);

  const open = useCallback(async () => {
    setState('opening');
    setError('');
    try {
      const s = await apiPost<{ sessionId: string; wsPath: string; endsAt: string; server: string | null; bmc: string; autoSignIn?: boolean }>(`/browser-console/assets/${assetId}/session`, undefined, { timeout: 60_000 });
      sessionRef.current = s.sessionId;
      setInfo({ server: s.server, bmc: s.bmc, endsAt: new Date(s.endsAt).getTime(), autoSignIn: !!s.autoSignIn, openedAt: Date.now() });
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
  }, [assetId]);

  useEffect(() => {
    void open();
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(t);
      rfbRef.current?.disconnect();
    };
  }, [open]);

  const end = async () => {
    rfbRef.current?.disconnect();
    if (sessionRef.current) await apiDelete(`/browser-console/sessions/${sessionRef.current}`).catch(() => undefined);
    sessionRef.current = null;
    setState('closed');
  };

  const left = info ? info.endsAt - now : null;

  return (
    <div className="dark flex h-screen flex-col bg-[#050a18] text-slate-100">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary">
            <ShieldCheck className="h-4 w-4 text-primary-foreground" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-[0.18em] text-slate-400">Universal console</p>
            <h1 className="truncate text-sm font-semibold">
              {info?.server ?? 'Server'} <span className="font-mono text-xs font-normal text-slate-400">BMC {info?.bmc}</span>
            </h1>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {left !== null && state === 'connected' && (
            <span className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold tabular-nums ${left < 120_000 ? 'bg-red-500/15 text-red-300' : 'bg-white/10'}`}>
              <Clock className="h-3.5 w-3.5" /> {mmss(left)}
            </span>
          )}
          {state === 'connected' && (
            <>
              <button onClick={() => setShowPaste((v) => !v)} className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-1 text-xs hover:bg-white/10" title="Send text to the console browser's clipboard, then press Ctrl+V inside">
                <ClipboardPaste className="h-3.5 w-3.5" /> Paste text
              </button>
              <button onClick={() => void document.documentElement.requestFullscreen?.()} className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-1 text-xs hover:bg-white/10">
                <Maximize className="h-3.5 w-3.5" /> Full screen
              </button>
              <button onClick={() => void end()} className="inline-flex items-center gap-1.5 rounded-lg bg-red-500/90 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-500">
                <Power className="h-3.5 w-3.5" /> End
              </button>
            </>
          )}
        </div>
      </header>

      {info?.autoSignIn && state === 'connected' && now - info.openedAt < 60_000 && (
        <div className="border-b border-white/10 bg-primary/10 px-3 py-1.5 text-xs text-primary">
          IronWatch signs in to the BMC with this server&apos;s saved login. Then open its console (Dell: Virtual Console · HPE: Remote Console · Supermicro: iKVM/HTML5 · Lenovo: Remote Console · Gigabyte / Hexadata: H5Viewer).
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

      <div className="relative flex-1 overflow-hidden">
        <div ref={screenRef} className="h-full w-full" />
        {state !== 'connected' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
            {state === 'opening' && (
              <>
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                <p className="text-sm text-slate-300">Opening the BMC page in a console browser…</p>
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
                <p className="text-sm text-slate-300">The console is closed. The browser was wiped: nothing from this session is kept.</p>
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
