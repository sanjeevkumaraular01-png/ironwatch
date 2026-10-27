'use client';

import { useEffect, useRef, useState } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, Volume2, VolumeX } from 'lucide-react';
import { toast } from 'sonner';
import { useRecentAlerts } from '@/hooks/use-alerts';
import {
  audioAllowed,
  getSoundSettings,
  onSoundSettings,
  playAlertSound,
  setSoundSettings,
  testAlertSound,
  unlockAudioOnInteraction,
  type SoundMode,
  type SoundSettings,
} from '@/lib/alert-sound';

const REPEAT_MS = 60_000;

function useSoundSettings(): SoundSettings {
  const [s, setS] = useState<SoundSettings>({ mode: 'all', repeat: true });
  useEffect(() => {
    setS(getSoundSettings());
    return onSoundSettings(() => setS(getSoundSettings()));
  }, []);
  return s;
}

/**
 * Plays a sound when a new alert opens (live, or found by the 30-second refresh): an alarm for critical, a chime
 * for warnings and errors. A critical alert keeps sounding every minute until someone acknowledges it.
 */
export function AlertSoundWatcher() {
  const settings = useSoundSettings();
  const { data } = useRecentAlerts(20);
  const seen = useRef<Set<string> | null>(null);
  const lastAlarm = useRef(0);
  const warnedBlocked = useRef(false);

  useEffect(() => unlockAudioOnInteraction(), []);

  const open = (data?.items ?? []).filter((a) => a.status === 'OPEN');
  const openCritical = open.some((a) => a.severity === 'CRITICAL');

  useEffect(() => {
    if (!data) return;
    const ids = new Set(data.items.map((a) => a.id));
    // The alerts already open when the page loads do not ring; only new ones do
    if (!seen.current) {
      seen.current = ids;
      return;
    }
    const fresh = data.items.filter((a) => a.status === 'OPEN' && !seen.current!.has(a.id));
    seen.current = ids;
    if (!fresh.length || settings.mode === 'off') return;
    const critical = fresh.some((a) => a.severity === 'CRITICAL');
    if (!critical && settings.mode === 'critical') return;
    if (!critical && !fresh.some((a) => a.severity === 'WARNING' || a.severity === 'ERROR')) return;
    const played = playAlertSound(critical ? 'critical' : 'warning');
    if (played && critical) lastAlarm.current = Date.now();
    if (!played && !audioAllowed() && !warnedBlocked.current) {
      warnedBlocked.current = true;
      toast.warning('New alert. Click anywhere on the page once so IronWatch can play alert sounds.');
    }
  }, [data, settings.mode]);

  // Critical alarm again every minute until acknowledged
  useEffect(() => {
    if (!openCritical || settings.mode === 'off' || !settings.repeat) return;
    const t = setInterval(() => {
      if (Date.now() - lastAlarm.current >= REPEAT_MS - 1000 && playAlertSound('critical')) lastAlarm.current = Date.now();
    }, 5_000);
    return () => clearInterval(t);
  }, [openCritical, settings.mode, settings.repeat]);

  return null;
}

const MODES: Array<{ value: SoundMode; label: string }> = [
  { value: 'all', label: 'Warnings and critical' },
  { value: 'critical', label: 'Critical only' },
  { value: 'off', label: 'Off' },
];

/** Header button: alert sound on / off and options, remembered in this browser. */
export function AlertSoundToggle() {
  const s = useSoundSettings();
  const item = 'flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-sm text-foreground outline-none hover:bg-accent';
  const tick = (on: boolean) => <span className="flex h-4 w-4 items-center justify-center">{on && <Check className="h-3.5 w-3.5 text-primary" />}</span>;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground" title="Alert sound" aria-label="Alert sound">
          {s.mode === 'off' ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className="z-50 min-w-[240px] rounded-lg border border-border bg-popover p-1 shadow-lg">
          <DropdownMenu.Label className="px-2.5 py-1.5 text-xs font-semibold text-muted-foreground">Alert sound in this browser</DropdownMenu.Label>
          {MODES.map((m) => (
            <DropdownMenu.Item key={m.value} className={item} onSelect={(e) => { e.preventDefault(); setSoundSettings({ mode: m.value }); }}>
              {tick(s.mode === m.value)} {m.label}
            </DropdownMenu.Item>
          ))}
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item className={item} disabled={s.mode === 'off'} onSelect={(e) => { e.preventDefault(); setSoundSettings({ repeat: !s.repeat }); }}>
            {tick(s.repeat)} Repeat critical every minute until acknowledged
          </DropdownMenu.Item>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item className={item} onSelect={(e) => { e.preventDefault(); void testAlertSound('warning'); }}>
            <span className="w-4" /> Test warning sound
          </DropdownMenu.Item>
          <DropdownMenu.Item className={item} onSelect={(e) => { e.preventDefault(); void testAlertSound('critical'); }}>
            <span className="w-4" /> Test critical alarm
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
