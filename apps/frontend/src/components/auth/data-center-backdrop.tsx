'use client';

// Decorative, CSS-only "server room" backdrop for the auth pages: a perspective grid floor
// that drifts toward the viewer, faint rack silhouettes with blinking LEDs, and a soft glow.
const RACKS: Array<{ left: string; bottom: string; scale: number; delay: number; units: number }> = [
  { left: '6%', bottom: '14%', scale: 0.9, delay: 0, units: 9 },
  { left: '15%', bottom: '10%', scale: 1.1, delay: 0.7, units: 11 },
  { left: '24%', bottom: '17%', scale: 0.8, delay: 1.4, units: 8 },
  { left: '72%', bottom: '12%', scale: 1.0, delay: 0.3, units: 10 },
  { left: '82%', bottom: '18%', scale: 0.85, delay: 1.1, units: 8 },
  { left: '90%', bottom: '9%', scale: 1.15, delay: 1.9, units: 11 },
];

const LED = ['#22c55e', '#22c55e', '#3b82f6', '#22c55e', '#f59e0b'];

export function DataCenterBackdrop() {
  return (
    <div aria-hidden className="dc-backdrop pointer-events-none absolute inset-0 overflow-hidden">
      {/* Base gradient + glow */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_-10%,rgba(59,130,246,0.28),transparent_60%),linear-gradient(180deg,#050a18_0%,#0a1428_55%,#0f1d3a_100%)]" />

      {/* Perspective grid floor */}
      <div className="dc-floor absolute left-[-50%] right-[-50%] bottom-0 h-[62%]">
        <div className="dc-floor-grid h-full w-full" />
      </div>

      {/* Horizon haze */}
      <div className="absolute inset-x-0 top-[38%] h-40 bg-gradient-to-b from-[#050a18] via-[#050a18]/70 to-transparent" />

      {/* Rack silhouettes */}
      {RACKS.map((r, i) => (
        <div
          key={i}
          className="dc-rack absolute w-12 rounded-sm border border-sky-300/15 bg-slate-900/60 p-1"
          style={{ left: r.left, bottom: r.bottom, transform: `scale(${r.scale})`, animationDelay: `${r.delay}s` }}
        >
          {Array.from({ length: r.units }).map((_, u) => (
            <div key={u} className="mb-1 flex h-2 items-center justify-between rounded-[2px] bg-slate-800/80 px-1 last:mb-0">
              <span className="h-px w-4 bg-slate-600/70" />
              <span
                className="dc-led h-1 w-1 rounded-full"
                style={{ background: LED[(i + u) % LED.length], animationDelay: `${((i * 7 + u * 3) % 11) * 0.23}s` }}
              />
            </div>
          ))}
        </div>
      ))}

      {/* Scanning light sweep */}
      <div className="dc-sweep absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-sky-400/[0.06] to-transparent" />

      <style>{`
        .dc-floor { perspective: 600px; }
        .dc-floor-grid {
          transform: rotateX(62deg);
          transform-origin: top center;
          background-image:
            linear-gradient(to right, rgba(56, 189, 248, 0.16) 1px, transparent 1px),
            linear-gradient(to bottom, rgba(56, 189, 248, 0.16) 1px, transparent 1px);
          background-size: 64px 64px;
          mask-image: linear-gradient(to bottom, transparent 0%, black 25%, black 100%);
          -webkit-mask-image: linear-gradient(to bottom, transparent 0%, black 25%, black 100%);
          animation: dc-floor-drift 9s linear infinite;
        }
        .dc-rack { animation: dc-rack-float 7s ease-in-out infinite; }
        .dc-led { animation: dc-led-blink 1.6s steps(2, start) infinite; }
        .dc-sweep { left: -40%; animation: dc-sweep 14s ease-in-out infinite; }
        @keyframes dc-floor-drift { from { background-position: 0 0; } to { background-position: 0 64px; } }
        @keyframes dc-rack-float { 0%, 100% { translate: 0 0; } 50% { translate: 0 -6px; } }
        @keyframes dc-led-blink { 0%, 100% { opacity: 1; } 50% { opacity: 0.2; } }
        @keyframes dc-sweep { 0% { left: -40%; } 100% { left: 110%; } }
        @media (prefers-reduced-motion: reduce) {
          .dc-floor-grid, .dc-rack, .dc-led, .dc-sweep { animation: none !important; }
        }
      `}</style>
    </div>
  );
}
