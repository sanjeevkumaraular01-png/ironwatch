'use client';

/**
 * Alert sounds, made by the browser (Web Audio): no sound files. Browsers only allow sound after the person
 * has clicked or typed on the page once, so the audio is unlocked on the first interaction.
 */

export type SoundMode = 'all' | 'critical' | 'off';
export interface SoundSettings {
  mode: SoundMode;
  /** Critical alarm again every minute while a critical alert is open and nobody acknowledged it */
  repeat: boolean;
}

const KEY = 'iw-alert-sound';
const DEFAULTS: SoundSettings = { mode: 'all', repeat: true };
const listeners = new Set<() => void>();

export function getSoundSettings(): SoundSettings {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<SoundSettings>) };
  } catch {
    return DEFAULTS;
  }
}

export function setSoundSettings(next: Partial<SoundSettings>) {
  const merged = { ...getSoundSettings(), ...next };
  try {
    localStorage.setItem(KEY, JSON.stringify(merged));
  } catch {
    // private window: the setting lasts for this page only
  }
  listeners.forEach((l) => l());
  return merged;
}

export function onSoundSettings(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

let ctx: AudioContext | null = null;
function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  ctx ??= new AC();
  return ctx;
}

/** Call once: the first click or key press anywhere allows sound for the rest of the visit. */
export function unlockAudioOnInteraction() {
  if (typeof window === 'undefined') return;
  const unlock = () => {
    void audio()?.resume();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}

/** False when the browser still blocks sound (nobody has clicked on the page yet). */
export const audioAllowed = () => audio()?.state === 'running';

function tone(c: AudioContext, freq: number, start: number, dur: number, type: OscillatorType, volume: number) {
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.02);
  gain.gain.setValueAtTime(volume, start + dur - 0.04);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(gain).connect(c.destination);
  osc.start(start);
  osc.stop(start + dur + 0.02);
}

/** Critical: a two-tone alarm, about 2 seconds. Warning: a short rising chime. */
export function playAlertSound(kind: 'critical' | 'warning') {
  const c = audio();
  if (!c || c.state !== 'running') return false;
  const t = c.currentTime + 0.05;
  if (kind === 'critical') {
    for (let i = 0; i < 4; i++) {
      tone(c, 932, t + i * 0.5, 0.24, 'square', 0.12);
      tone(c, 698, t + i * 0.5 + 0.25, 0.24, 'square', 0.12);
    }
  } else {
    tone(c, 659, t, 0.16, 'sine', 0.25);
    tone(c, 880, t + 0.17, 0.26, 'sine', 0.25);
  }
  return true;
}

/** For the "Test" buttons: the click itself allows sound, so wait for the audio to start. */
export async function testAlertSound(kind: 'critical' | 'warning') {
  await audio()?.resume();
  return playAlertSound(kind);
}
