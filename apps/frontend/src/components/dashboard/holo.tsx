'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import type { Overview } from './overview-panels';

/** Moving grid and glow behind the holographic pages. */
export function HoloBackdrop() {
  return <div className="holo-grid" aria-hidden />;
}

/** Counts up to the value when it first appears or changes (instant in light mode or with reduced motion). */
export function useCountUp(value: number, ms = 900) {
  const [shown, setShown] = useState(value);
  const from = useRef(0);
  useEffect(() => {
    if (typeof document !== 'undefined' && (document.documentElement.hasAttribute('data-lite') || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)) {
      setShown(value);
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - start) / ms);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(Math.round(a + (value - a) * eased));
      if (p < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return shown;
}

export function CountUp({ value, className }: { value: number; className?: string }) {
  const n = useCountUp(value);
  return <span className={cn('tabular-nums', className)}>{n.toLocaleString('en-IN')}</span>;
}

/**
 * Fleet radar: every location is a blip around the sweep, nearer the centre the more devices it has,
 * red when something there is down. The centre shows how much of the fleet is up.
 */
export function FleetRadar({ data }: { data?: Overview }) {
  const locs = data?.locations ?? [];
  const max = Math.max(1, ...locs.map((l) => l.devices));
  const up = data?.fleet.up ?? 0;
  const total = data?.fleet.devices ?? 0;
  const pct = total ? Math.round((up / total) * 100) : 0;
  return (
    <section className="holo-panel hud-corners relative overflow-hidden p-5">
      <div className="scanline" />
      <p className="hud-label">Fleet radar</p>
      <div className="relative mx-auto mt-3 aspect-square w-full max-w-[260px]">
        {/* rings */}
        {[1, 0.72, 0.44].map((r) => (
          <div key={r} className="absolute rounded-full border border-cyan-400/20" style={{ inset: `${((1 - r) / 2) * 100}%` }} />
        ))}
        <div className="absolute inset-0 rounded-full border border-cyan-400/40 shadow-[0_0_30px_-8px_hsl(var(--neon-cyan)/0.6)]" />
        <div className="absolute left-1/2 top-0 h-full w-px bg-cyan-400/10" />
        <div className="absolute left-0 top-1/2 h-px w-full bg-cyan-400/10" />
        <div className="radar-sweep absolute inset-0" aria-hidden />
        {locs.map((l, i) => {
          const angle = (i / Math.max(1, locs.length)) * Math.PI * 2 - Math.PI / 2;
          // Bigger sites sit nearer the centre, but never on the centre figure
          const radius = 0.44 - (l.devices / max) * 0.14;
          const x = 50 + Math.cos(angle) * radius * 100;
          const y = 50 + Math.sin(angle) * radius * 100;
          const bad = l.down > 0;
          return (
            <Link
              key={l.id}
              href={`/locations/${l.id}`}
              className="group absolute -translate-x-1/2 -translate-y-1/2"
              style={{ left: `${x}%`, top: `${y}%` }}
              title={`${l.name}: ${l.devices} devices, ${l.down} down, ${l.powerA} A`}
            >
              <span className={cn('blip block h-2.5 w-2.5 rounded-full', bad ? 'bg-red-500 text-red-500' : 'bg-emerald-400 text-emerald-400')} />
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 whitespace-nowrap text-[10px] font-medium text-cyan-100/80 opacity-80 group-hover:opacity-100">{l.name}</span>
            </Link>
          );
        })}
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className={cn('text-3xl font-bold', pct >= 95 ? 'neon-text-green' : pct >= 70 ? 'neon-text' : 'neon-text-red')}>
            <CountUp value={pct} />%
          </span>
          <span className="hud-label">up</span>
        </div>
      </div>
      <p className="mt-3 text-center text-xs text-muted-foreground">
        {locs.length ? `${locs.length} location${locs.length === 1 ? '' : 's'} · ${up}/${total} devices up` : 'Set up Locations to see them here'}
      </p>
    </section>
  );
}

/** Endless ticker of the latest events across the top of the dashboard. */
export function DataStream({ data }: { data?: Overview }) {
  const items = (data?.activity ?? []).slice(0, 12);
  if (!items.length) return null;
  const tone = { good: 'text-emerald-300', warn: 'text-amber-300', bad: 'text-red-300', info: 'text-cyan-300' } as const;
  const row = items.map((a) => (
    <span key={a.id} className="inline-flex items-center gap-2 px-6 text-xs">
      <span className={cn('h-1.5 w-1.5 rounded-full bg-current', tone[a.tone])} />
      <span className={tone[a.tone]}>{a.label}</span>
      {a.target && <span className="text-foreground">{a.target}</span>}
      <span className="text-muted-foreground">· {a.actor}</span>
    </span>
  ));
  return (
    <div className="holo-panel relative overflow-hidden py-2" aria-label="Latest activity">
      <div className="data-stream">
        <span className="flex">{row}</span>
        <span className="flex" aria-hidden>
          {row}
        </span>
      </div>
    </div>
  );
}
