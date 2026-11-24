'use client';

import { useEffect, useState } from 'react';
import { Sparkles, Zap, ZapOff } from 'lucide-react';

type Mode = 'auto' | 'high' | 'lite';
const KEY = 'iw-effects';

const read = (): Mode => {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'high' || v === 'lite' ? v : 'auto';
  } catch {
    return 'auto';
  }
};

/**
 * People who asked for less motion, Data Saver, and really weak machines get the light look automatically.
 * The bar is low on purpose: Chrome and Edge round deviceMemory down to a power of two and cap it at 8, so an
 * ordinary 6 GB laptop or most phones report 4 and used to lose every effect, while Firefox (which does not
 * expose deviceMemory) kept them. Anyone can still force it from the header switch.
 */
function prefersLite() {
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return !!reduced || !!nav.connection?.saveData || (nav.hardwareConcurrency ?? 8) <= 2 || (nav.deviceMemory ?? 8) <= 2;
}

function apply(mode: Mode) {
  const lite = mode === 'lite' || (mode === 'auto' && prefersLite());
  if (lite) document.documentElement.setAttribute('data-lite', '');
  else document.documentElement.removeAttribute('data-lite');
}

/** Sets the effects level once on load (no visible flash: it only removes animations). */
export function EffectsBoot() {
  useEffect(() => apply(read()), []);
  return null;
}

const NEXT: Record<Mode, Mode> = { auto: 'high', high: 'lite', lite: 'auto' };
const LABEL: Record<Mode, string> = { auto: 'Effects: automatic', high: 'Effects: full', lite: 'Effects: light (faster)' };

/** Header button: automatic → full → light. */
export function EffectsToggle() {
  const [mode, setMode] = useState<Mode>('auto');
  useEffect(() => setMode(read()), []);
  const Icon = mode === 'high' ? Zap : mode === 'lite' ? ZapOff : Sparkles;
  return (
    <button
      onClick={() => {
        const next = NEXT[mode];
        try {
          localStorage.setItem(KEY, next);
        } catch {
          /* private window: still applies for this visit */
        }
        setMode(next);
        apply(next);
      }}
      className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      title={`${LABEL[mode]} (click to change)`}
      aria-label={LABEL[mode]}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}
