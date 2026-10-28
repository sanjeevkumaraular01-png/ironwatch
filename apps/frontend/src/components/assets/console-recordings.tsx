'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Dialog from '@radix-ui/react-dialog';
import { AxiosError } from 'axios';
import { format, formatDistanceStrict } from 'date-fns';
import { toast } from 'sonner';
import { Film, Loader2, Pause, Play, Trash2, X } from 'lucide-react';
import { api, apiGet } from '@/lib/api';

interface Recording {
  id: string;
  openedBy: string;
  clientIp: string | null;
  startedAt: string;
  endedAt: string | null;
  bytes: number;
}

interface Frame {
  ms: number;
  data: Uint8Array;
}

/** Recording file: gzip of frames [uint32 ms][uint32 length][bytes], as written by the KVM proxy. */
async function loadFrames(id: string): Promise<Frame[]> {
  const res = await api.get(`/recordings/${id}/file`, { responseType: 'arraybuffer', timeout: 300_000 });
  const raw = new Uint8Array(await new Response(new Blob([res.data as ArrayBuffer]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const view = new DataView(raw.buffer);
  const frames: Frame[] = [];
  for (let o = 0; o + 8 <= raw.length; ) {
    const ms = view.getUint32(o);
    const len = view.getUint32(o + 4);
    frames.push({ ms, data: raw.subarray(o + 8, o + 8 + len) });
    o += 8 + len;
  }
  return frames;
}

/** A stand-in for the WebSocket: noVNC reads the recorded server bytes from it and its replies go nowhere. */
class ReplayChannel {
  binaryType = 'arraybuffer';
  protocol = '';
  readyState = 0;
  onopen: ((e: Event) => void) | null = null;
  onmessage: ((e: { data: ArrayBuffer }) => void) | null = null;
  onclose: ((e: { code: number; reason: string; wasClean: boolean }) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  send() {}
  close() {
    this.readyState = 3;
    this.onclose?.({ code: 1000, reason: '', wasClean: true });
  }
  open() {
    this.readyState = 1;
    this.onopen?.(new Event('open'));
  }
  push(data: Uint8Array) {
    this.onmessage?.({ data: data.slice().buffer });
  }
}

const mmss = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function Player({ rec, onClose }: { rec: Recording; onClose: () => void }) {
  const screenRef = useRef<HTMLDivElement>(null);
  const [frames, setFrames] = useState<Frame[] | null>(null);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [position, setPosition] = useState(0);
  const state = useRef<{ channel: ReplayChannel | null; index: number; timer: ReturnType<typeof setTimeout> | null; rfb: { disconnect: () => void } | null }>({
    channel: null,
    index: 0,
    timer: null,
    rfb: null,
  });

  useEffect(() => {
    let cancelled = false;
    loadFrames(rec.id).then(
      (f) => !cancelled && setFrames(f),
      (e) => !cancelled && setError(e instanceof AxiosError ? 'Could not load the recording' : String(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [rec.id]);

  // Start noVNC on the recorded stream once it is loaded
  useEffect(() => {
    if (!frames || !screenRef.current) return;
    let alive = true;
    const s = state.current;
    void (async () => {
      const [{ default: RFB }, { initLogging }] = await Promise.all([import('@novnc/novnc/lib/rfb'), import('@novnc/novnc/lib/util/logging')]);
      if (!alive || !screenRef.current) return;
      initLogging('none');
      const channel = new ReplayChannel();
      const rfb = new RFB(screenRef.current, channel as never) as unknown as {
        scaleViewport: boolean;
        viewOnly: boolean;
        disconnect: () => void;
        sendCredentials: (c: { password: string }) => void;
        addEventListener: (e: string, f: () => void) => void;
      };
      rfb.scaleViewport = true;
      rfb.viewOnly = true;
      // Sessions where the browser logged in itself: any answer works, the recorded server says OK
      rfb.addEventListener('credentialsrequired', () => rfb.sendCredentials({ password: 'replay' }));
      s.channel = channel;
      s.rfb = rfb;
      s.index = 0;
      channel.open();
    })();
    return () => {
      alive = false;
      if (s.timer) clearTimeout(s.timer);
      s.rfb?.disconnect();
    };
  }, [frames]);

  // Feed frames on their recorded timing, scaled by the speed
  useEffect(() => {
    const s = state.current;
    if (!frames || !playing || !s.channel) return;
    const tick = () => {
      const f = frames[s.index];
      if (!f) {
        setPlaying(false);
        return;
      }
      s.channel?.push(f.data);
      setPosition(f.ms);
      s.index++;
      const next = frames[s.index];
      s.timer = next ? setTimeout(tick, Math.max(0, (next.ms - f.ms) / speed)) : null;
      if (!next) setPlaying(false);
    };
    s.timer = setTimeout(tick, 0);
    return () => {
      if (s.timer) clearTimeout(s.timer);
    };
  }, [frames, playing, speed]);

  const total = frames?.length ? frames[frames.length - 1].ms : 0;
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/70" />
        <Dialog.Content className="fixed inset-4 z-50 flex flex-col rounded-xl border border-border bg-card p-4 shadow-xl md:inset-10">
          <div className="mb-3 flex items-center justify-between gap-3">
            <Dialog.Title className="text-sm font-semibold text-foreground">
              Recording · {format(new Date(rec.startedAt), 'dd MMM yyyy, HH:mm:ss')}
              {rec.clientIp ? ` · from ${rec.clientIp}` : ''}
            </Dialog.Title>
            <Dialog.Close className="rounded-md p-1 text-muted-foreground hover:bg-accent" aria-label="Close">
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>
          <div className="relative flex-1 overflow-hidden rounded-lg bg-black">
            <div ref={screenRef} className="h-full w-full" />
            {!frames && !error && (
              <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-300">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading recording…
              </div>
            )}
            {error && <div className="absolute inset-0 flex items-center justify-center text-sm text-red-300">{error}</div>}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              onClick={() => setPlaying((p) => !p)}
              disabled={!frames}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />} {playing ? 'Pause' : 'Play'}
            </button>
            <span className="font-mono text-sm tabular-nums text-foreground">
              {mmss(position)} / {mmss(total)}
            </span>
            <div className="h-1.5 min-w-[120px] flex-1 rounded-full bg-muted">
              <div className="h-1.5 rounded-full bg-primary" style={{ width: total ? `${(position / total) * 100}%` : '0%' }} />
            </div>
            <label htmlFor="rec-speed" className="text-xs text-muted-foreground">
              Speed
            </label>
            <select id="rec-speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="rounded-md border border-border bg-background px-2 py-1 text-sm">
              {[1, 2, 4, 8].map((x) => (
                <option key={x} value={x}>
                  {x}×
                </option>
              ))}
            </select>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Screen recordings of this server's KVM sessions, newest first. */
export function ConsoleRecordings({ assetId }: { assetId: string }) {
  const qc = useQueryClient();
  const [playing, setPlaying] = useState<Recording | null>(null);
  const list = useQuery({ queryKey: ['recordings', assetId], queryFn: () => apiGet<Recording[]>(`/assets/${assetId}/recordings`), retry: false });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/recordings/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['recordings', assetId] });
      toast.success('Recording deleted');
    },
  });
  if (list.error instanceof AxiosError && list.error.response?.status === 403) return null;
  const rows = list.data ?? [];

  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <Film className="h-4 w-4 text-primary" /> Console recordings
      </h3>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Every KVM session on this server is recorded (the screen only; keystrokes are never stored) and kept for 30 days.
      </p>
      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">No recordings yet.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-1.5 font-medium">Started</th>
                <th className="py-1.5 font-medium">Who</th>
                <th className="py-1.5 font-medium">From</th>
                <th className="py-1.5 font-medium">Length</th>
                <th className="py-1.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="py-1.5 text-foreground">{format(new Date(r.startedAt), 'dd MMM, HH:mm')}</td>
                  <td className="py-1.5 text-muted-foreground">{r.openedBy.startsWith('share:') ? 'Customer (console link)' : 'Staff'}</td>
                  <td className="py-1.5 font-mono text-xs text-muted-foreground">{r.clientIp ?? '—'}</td>
                  <td className="py-1.5 text-muted-foreground">
                    {r.endedAt ? formatDistanceStrict(new Date(r.endedAt), new Date(r.startedAt)) : 'in progress'} · {(r.bytes / 1024 / 1024).toFixed(1)} MB
                  </td>
                  <td className="py-1.5 text-right">
                    <button onClick={() => setPlaying(r)} disabled={!r.endedAt} className="mr-1 inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-foreground hover:bg-accent disabled:opacity-50">
                      <Play className="h-3 w-3" /> Play
                    </button>
                    <button
                      onClick={() => remove.mutate(r.id)}
                      disabled={!r.endedAt || remove.isPending}
                      title={r.endedAt ? undefined : 'Still recording: end the console first'}
                      className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-red-500 disabled:opacity-40"
                      aria-label="Delete recording"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {playing && <Player rec={playing} onClose={() => setPlaying(null)} />}
    </div>
  );
}
