'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import { AlertTriangle, ChevronLeft, ChevronRight, Expand, Pause, Play, RadioTower, Server, ShieldCheck, Thermometer, X, Zap } from 'lucide-react';
import { apiGet } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useRecentAlerts } from '@/hooks/use-alerts';
import { AlertSoundWatcher } from '@/components/layout/alert-sound';
import { LocationsPanel, TopPowerPanel, useOverview } from '@/components/dashboard/overview-panels';
import { CountUp, DataStream, FleetRadar, HoloBackdrop } from '@/components/dashboard/holo';

const SLIDE_MS = 15_000;
const SLIDES = ['Overview', 'Locations', 'Alerts', 'Sensors & power'] as const;

interface SensorsResponse {
  sensors: Array<{ assetId: string; hostname: string | null; name: string; value: number; unit: string | null; problem: 'critical' | 'warning' | null }>;
  summary: { critical: number; warning: number; hottestInlet: { hostname: string | null; value: number } | null };
}

/**
 * NOC wall: a full-screen view for a TV in the operations room. Slides rotate every 15 seconds (pause with the
 * space bar, step with the arrow keys); a critical problem keeps the alerts slide on screen.
 */
export default function NocWallPage() {
  const { data } = useOverview();
  const { data: alertData } = useRecentAlerts(12);
  const { data: sensors } = useQuery({ queryKey: ['noc-sensors'], queryFn: () => apiGet<SensorsResponse>('/sensors'), refetchInterval: 60_000 });
  const [slide, setSlide] = useState(0);
  const [paused, setPaused] = useState(false);
  const [now, setNow] = useState<Date | null>(null);
  const alerts = alertData?.items ?? [];
  const critical = alerts.some((a) => a.severity === 'CRITICAL');

  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (paused) return;
    const t = setInterval(() => setSlide((s) => (critical ? 2 : (s + 1) % SLIDES.length)), SLIDE_MS);
    return () => clearInterval(t);
  }, [paused, critical]);
  const step = useCallback((d: number) => setSlide((s) => (s + d + SLIDES.length) % SLIDES.length), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') step(1);
      if (e.key === 'ArrowLeft') step(-1);
      if (e.key === ' ') {
        e.preventDefault();
        setPaused((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step]);

  const f = data?.fleet;
  return (
    <div className="dark holo-scope relative isolate min-h-screen overflow-hidden bg-[hsl(228_60%_4%)] px-6 py-5 text-foreground">
      <HoloBackdrop />
      <AlertSoundWatcher />

      <header className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-violet-500 shadow-[0_0_30px_-4px_hsl(var(--neon-cyan))]">
            <ShieldCheck className="h-6 w-6 text-slate-950" />
          </span>
          <div>
            <p className="hud-label">Webyne IronWatch · NOC</p>
            <p className="text-xl font-bold">{SLIDES[slide]}</p>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={() => step(-1)} className="rounded-lg p-2 text-cyan-200/70 hover:bg-white/5" aria-label="Previous slide">
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button onClick={() => setPaused((p) => !p)} className="rounded-lg p-2 text-cyan-200/70 hover:bg-white/5" aria-label={paused ? 'Resume' : 'Pause'}>
            {paused ? <Play className="h-5 w-5" /> : <Pause className="h-5 w-5" />}
          </button>
          <button onClick={() => step(1)} className="rounded-lg p-2 text-cyan-200/70 hover:bg-white/5" aria-label="Next slide">
            <ChevronRight className="h-5 w-5" />
          </button>
          <button onClick={() => document.documentElement.requestFullscreen?.().catch(() => undefined)} className="rounded-lg p-2 text-cyan-200/70 hover:bg-white/5" aria-label="Full screen">
            <Expand className="h-5 w-5" />
          </button>
          <Link href="/dashboard" className="rounded-lg p-2 text-cyan-200/70 hover:bg-white/5" aria-label="Leave NOC wall">
            <X className="h-5 w-5" />
          </Link>
          <div className="ml-3 text-right">
            <p className="neon-text text-3xl font-bold tabular-nums">{now ? now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '--:--:--'}</p>
            <p className="text-xs text-muted-foreground">{now ? now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }) : ''}</p>
          </div>
        </div>
      </header>

      {/* Slide progress */}
      <div className="mt-4 flex gap-2">
        {SLIDES.map((name, i) => (
          <button key={name} onClick={() => setSlide(i)} className="h-1 flex-1 overflow-hidden rounded-full bg-white/10" aria-label={name}>
            {i === slide && <span key={`${slide}-${paused}`} className={cn('block h-full bg-cyan-400 shadow-[0_0_10px_hsl(var(--neon-cyan))]', !paused && 'animate-[noc-progress_15s_linear_forwards]')} style={paused ? { width: '100%' } : undefined} />}
            {i < slide && <span className="block h-full w-full bg-cyan-400/40" />}
          </button>
        ))}
      </div>
      <style>{'@keyframes noc-progress { from { width: 0 } to { width: 100% } }'}</style>

      <main className="mt-5">
        {slide === 0 && (
          <div className="page-enter grid gap-5 xl:grid-cols-[1fr_1.4fr]">
            <FleetRadar data={data} />
            <div className="grid grid-cols-2 gap-5">
              <Big icon={Server} label="Devices up" value={f?.up ?? 0} sub={`of ${f?.devices ?? 0}`} tone="green" />
              <Big icon={AlertTriangle} label="Devices down" value={f?.down ?? 0} sub="offline or critical" tone={f?.down ? 'red' : 'cyan'} />
              <Big icon={AlertTriangle} label="Open alerts" value={f?.openAlerts ?? 0} sub={`${f?.alerts24h ?? 0} in 24 h`} tone={f?.openAlerts ? 'red' : 'cyan'} />
              <Big icon={Zap} label="Power" value={f?.powerA ?? 0} sub={`amps · ${Math.round((f?.powerW ?? 0) / 100) / 10} kW`} tone="cyan" />
              <Big icon={RadioTower} label="DC agents online" value={data?.agents.online ?? 0} sub={`of ${data?.agents.total ?? 0}`} tone={data && data.agents.online < data.agents.total ? 'red' : 'green'} />
              <Big icon={Server} label="Rented servers" value={f?.rented ?? 0} sub={`${f?.customers ?? 0} customers · ${f?.suspended ?? 0} suspended`} tone="cyan" />
            </div>
          </div>
        )}
        {slide === 1 && (
          <div className="page-enter text-lg">
            <LocationsPanel data={data} />
          </div>
        )}
        {slide === 2 && (
          <section className={cn('page-enter holo-panel p-6', critical && 'alarm')}>
            <p className="hud-label">Open alerts</p>
            {!alerts.length ? (
              <p className="neon-text-green py-16 text-center text-4xl font-bold">All clear</p>
            ) : (
              <ul className="mt-4 grid gap-3 lg:grid-cols-2">
                {alerts.map((a) => (
                  <li key={a.id} className={cn('rounded-xl border p-4', a.severity === 'CRITICAL' ? 'border-red-500/50 bg-red-500/10' : 'border-amber-500/40 bg-amber-500/5')}>
                    <p className={cn('text-lg font-semibold', a.severity === 'CRITICAL' ? 'neon-text-red' : 'text-amber-300')}>{a.ruleName}</p>
                    <p className="text-sm text-foreground">{a.assetHostname}</p>
                    <p className="text-xs text-muted-foreground">
                      {a.message} · {formatDistanceToNow(new Date(a.createdAt), { addSuffix: true })}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {slide === 3 && (
          <div className="page-enter grid gap-5 xl:grid-cols-2">
            <section className="holo-panel p-6">
              <p className="hud-label flex items-center gap-2">
                <Thermometer className="h-3.5 w-3.5" /> Sensor problems
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                {sensors ? `${sensors.summary.critical} critical · ${sensors.summary.warning} warning` : '…'}
                {sensors?.summary.hottestInlet ? ` · hottest intake ${sensors.summary.hottestInlet.value} °C (${sensors.summary.hottestInlet.hostname})` : ''}
              </p>
              <ul className="mt-4 space-y-2">
                {(sensors?.sensors ?? [])
                  .filter((x) => x.problem)
                  .slice(0, 10)
                  .map((x, i) => (
                    <li key={i} className="flex items-center justify-between rounded-lg bg-white/5 px-3 py-2">
                      <span>
                        <span className="font-medium">{x.hostname}</span> <span className="text-muted-foreground">{x.name}</span>
                      </span>
                      <span className={cn('font-bold tabular-nums', x.problem === 'critical' ? 'neon-text-red' : 'text-amber-300')}>
                        {x.value} {x.unit}
                      </span>
                    </li>
                  ))}
                {sensors && !sensors.sensors.some((x) => x.problem) && <li className="neon-text-green py-10 text-center text-2xl font-bold">All sensors normal</li>}
              </ul>
            </section>
            <TopPowerPanel data={data} />
          </div>
        )}
      </main>

      <div className="fixed inset-x-6 bottom-4">
        <DataStream data={data} />
      </div>
    </div>
  );
}

function Big({ icon: Icon, label, value, sub, tone }: { icon: React.ElementType; label: string; value: number; sub: string; tone: 'cyan' | 'green' | 'red' }) {
  return (
    <div className={cn('holo-panel hud-corners relative overflow-hidden p-5', tone === 'red' && value > 0 && 'alarm')}>
      <span className="scanline" />
      <p className="hud-label flex items-center gap-2">
        <Icon className="h-3.5 w-3.5" /> {label}
      </p>
      <p className={cn('mt-2 text-5xl font-bold', tone === 'green' ? 'neon-text-green' : tone === 'red' && value > 0 ? 'neon-text-red' : 'neon-text')}>
        <CountUp value={value} />
      </p>
      <p className="mt-1 text-sm text-muted-foreground">{sub}</p>
    </div>
  );
}
