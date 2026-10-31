'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { Check, Clock, Copy, Keyboard, KeyRound, Loader2, Maximize, Monitor, ShieldCheck } from 'lucide-react';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
const wsBase = () => (API_URL.replace(/\/api\/v1\/?$/, '') || window.location.origin).replace(/^http/, 'ws');

interface Info {
  server: string | null;
  status: 'PENDING' | 'ACTIVE' | 'ENDED';
  minutes: number;
  openBy: string;
  endsAt: string | null;
  endedReason: string | null;
  compat: boolean;
}
interface Progress {
  step: 'signing-in' | 'opening' | 'ready' | 'manual';
  message: string;
}
interface Login {
  username: string;
  password: string;
  expiresAt: string;
  minutes: number;
}
interface Connected {
  mode: 'vnc' | 'browser';
  wsPath: string;
  endsAt: string;
  compat: boolean;
  progress: Progress;
}

type RfbLike = { disconnect: () => void; sendCtrlAltDel: () => void; scaleViewport: boolean; resizeSession: boolean; background: string; addEventListener: (e: string, f: (ev: Event) => void) => void };

async function call<T>(path: string, method: 'GET' | 'POST' = 'GET'): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, { method, headers: { 'Content-Type': 'application/json' } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((Array.isArray(body?.message) ? body.message.join(', ') : body?.message) || `Request failed (${res.status})`);
  return (body?.data ?? body) as T;
}

const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** A customer's console link: one server's screen, keyboard and mouse for a few minutes, no account. */
export default function SharedConsolePage() {
  const { token } = useParams<{ token: string }>();
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState('');
  const [state, setState] = useState<'idle' | 'connecting' | 'connected' | 'closed'>('idle');
  const [endsAt, setEndsAt] = useState<number | null>(null);
  const [mode, setMode] = useState<'vnc' | 'browser'>('vnc');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [login, setLogin] = useState<Login | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [copied, setCopied] = useState<'username' | 'password' | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const screenRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const rfbRef = useRef<RfbLike | null>(null);

  const load = useCallback(async () => {
    try {
      const i = await call<Info>(`/public/console/${token}`);
      setInfo(i);
      if (i.endsAt) setEndsAt(new Date(i.endsAt).getTime());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => () => rfbRef.current?.disconnect(), []);

  // A console onto a BMC without VNC: IronWatch's browser signs in and opens the viewer; follow it until the screen is there
  useEffect(() => {
    if (mode !== 'browser' || state !== 'connected' || !progress || progress.step === 'ready' || progress.step === 'manual') return;
    const t = setInterval(async () => {
      const p = await call<Progress>(`/public/console/${token}/progress`).catch(() => null);
      if (p) setProgress(p);
    }, 2000);
    return () => clearInterval(t);
  }, [mode, state, progress, token]);

  const start = async () => {
    if (!screenRef.current) return;
    setError('');
    setState('connecting');
    try {
      const s = await call<Connected>(`/public/console/${token}/connect`, 'POST');
      setEndsAt(new Date(s.endsAt).getTime());
      setMode(s.mode);
      setProgress(s.mode === 'browser' ? s.progress : null);
      const [{ default: RFB }, { initLogging }, { encodings }] = await Promise.all([
        import('@novnc/novnc/lib/rfb'),
        import('@novnc/novnc/lib/util/logging'),
        import('@novnc/novnc/lib/encodings'),
      ]);
      initLogging('none');
      screenRef.current.innerHTML = '';
      const rfb = new RFB(screenRef.current, `${wsBase()}${s.wsPath}`) as unknown as RfbLike;
      if (s.compat) {
        // Older BMC VNC servers (Dell iDRAC7/8) send no video to a long encoding list
        const messages = (RFB as unknown as { messages: { clientEncodings: (sock: unknown, encs: number[]) => void } }).messages;
        (rfb as unknown as { _sendEncodings: () => void })._sendEncodings = function (this: { _sock: unknown }) {
          messages.clientEncodings(this._sock, [encodings.encodingHextile, encodings.encodingRaw, encodings.pseudoEncodingDesktopSize]);
        };
      }
      rfb.scaleViewport = true;
      rfb.resizeSession = false;
      rfb.background = '#000';
      rfb.addEventListener('connect', () => setState('connected'));
      rfb.addEventListener('disconnect', () => {
        rfbRef.current = null;
        setState('closed');
        void load();
      });
      rfbRef.current = rfb;
    } catch (e) {
      setState('idle');
      setError(e instanceof Error ? e.message : String(e));
      void load();
    }
  };

  // When the viewer did not open by itself: a 5-minute login inside the BMC, typed into the login page on the screen
  const getLogin = async () => {
    setLoginBusy(true);
    setLoginError('');
    try {
      setLogin(await call<Login>(`/public/console/${token}/login`, 'POST'));
    } catch (e) {
      setLoginError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoginBusy(false);
    }
  };
  const copy = async (what: 'username' | 'password') => {
    if (!login) return;
    try {
      await navigator.clipboard.writeText(login[what]);
      setCopied(what);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      setLoginError('Copy failed; select the text and copy it by hand');
    }
  };

  const left = endsAt ? endsAt - now : null;
  const ended = info?.status === 'ENDED' || (left !== null && left <= 0 && state !== 'connected');

  return (
    <div className="dark flex h-[100dvh] flex-col bg-[#050a18] text-slate-100">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary">
            <ShieldCheck className="h-5 w-5 text-primary-foreground" />
          </span>
          <div>
            <p className="text-[11px] uppercase tracking-[0.18em] text-slate-400">Webyne IronWatch</p>
            <h1 className="text-sm font-semibold">Remote console{info?.server ? ` · ${info.server}` : ''}</h1>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {left !== null && !ended && (
            <span className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold tabular-nums ${left < 60_000 ? 'bg-red-500/15 text-red-300' : 'bg-white/10 text-slate-100'}`}>
              <Clock className="h-4 w-4" /> {mmss(left)} left
            </span>
          )}
          {state === 'connected' && (
            <>
              {mode === 'vnc' && (
                <button onClick={() => rfbRef.current?.sendCtrlAltDel()} className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-sm hover:bg-white/10">
                  <Keyboard className="h-4 w-4" /> Ctrl+Alt+Del
                </button>
              )}
              <button onClick={() => frameRef.current?.requestFullscreen?.()} className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-sm hover:bg-white/10">
                <Maximize className="h-4 w-4" /> Full screen
              </button>
            </>
          )}
        </div>
      </header>

      <main className="flex min-h-0 flex-1 flex-col p-4">
        <div ref={frameRef} className="relative min-h-0 flex-1 overflow-hidden rounded-xl border border-white/10 bg-black">
          <div ref={screenRef} className="h-full w-full" />
          {state === 'connected' && mode === 'browser' && progress && progress.step !== 'ready' && progress.step !== 'manual' && (
            <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-center gap-2 bg-black/60 px-3 py-2 text-xs text-slate-200">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" /> {progress.message}
            </div>
          )}
          {state === 'connected' && mode === 'browser' && progress?.step === 'manual' && (
            <div className="absolute inset-x-0 top-0 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 bg-amber-500/20 px-3 py-2 text-xs text-amber-100 backdrop-blur-sm">
              {login ? (
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <KeyRound className="h-3.5 w-3.5" /> Type this into the login page on the screen (valid {login.minutes} min):
                  </span>
                  {(['username', 'password'] as const).map((what) => (
                    <button key={what} onClick={() => void copy(what)} className="inline-flex items-center gap-1.5 rounded-md border border-amber-300/40 bg-black/40 px-2 py-1 font-mono text-sm text-white" title={`Copy ${what}`}>
                      <span className="text-[10px] uppercase tracking-wider text-amber-200/80">{what}</span> {login[what]}
                      {copied === what ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5 opacity-70" />}
                    </button>
                  ))}
                </>
              ) : (
                <>
                  <span>{progress.message}</span>
                  <button onClick={() => void getLogin()} disabled={loginBusy} className="inline-flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 font-semibold text-primary-foreground disabled:opacity-60">
                    {loginBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />} Get a login for this server
                  </button>
                </>
              )}
              {loginError && <span className="text-red-200">{loginError}</span>}
            </div>
          )}
          {state !== 'connected' && (
            <div className="absolute inset-0 flex items-center justify-center p-6">
              <div className="max-w-md text-center">
                {!info && !error && <Loader2 className="mx-auto h-8 w-8 animate-spin text-slate-400" />}
                {error && !info && <p className="text-sm text-red-300">{error}</p>}
                {info && ended && (
                  <>
                    <Clock className="mx-auto mb-3 h-8 w-8 text-slate-400" />
                    <p className="text-lg font-semibold">This console session has ended</p>
                    <p className="mt-1 text-sm text-slate-400">{info.endedReason ?? 'The time is up.'} Ask your provider for a new link if you need more time.</p>
                  </>
                )}
                {info && !ended && (
                  <>
                    <Monitor className="mx-auto mb-3 h-9 w-9 text-primary" />
                    <p className="text-lg font-semibold">{state === 'closed' ? 'The console was disconnected' : 'Server console'}</p>
                    <p className="mt-1 text-sm text-slate-400">
                      {info.status === 'PENDING'
                        ? `You get ${info.minutes} minutes of screen, keyboard and mouse access. The time starts when you press Start.`
                        : 'You can reconnect until your time is up.'}
                    </p>
                    {error && <p className="mt-3 text-sm text-red-300">{error}</p>}
                    <button
                      onClick={() => void start()}
                      disabled={state === 'connecting'}
                      className="mt-5 inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60"
                    >
                      {state === 'connecting' && <Loader2 className="h-4 w-4 animate-spin" />}
                      {info.status === 'PENDING' ? `Start console (${info.minutes} min)` : 'Connect'}
                    </button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
        <p className="mt-3 text-center text-xs text-slate-500">
          Click inside the screen to type. The session closes by itself when the time is up. Everything you do here is logged.
        </p>
      </main>
    </div>
  );
}
