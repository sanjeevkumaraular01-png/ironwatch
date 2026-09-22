'use client';

import { cn } from '@/lib/utils';

interface DataCenterLoaderProps {
  label?: string;
  className?: string;
  racks?: number;
}

const LED_COLORS = ['bg-green-500', 'bg-green-500', 'bg-blue-500', 'bg-amber-400'];

export function DataCenterLoader({ label = 'Loading assets...', className, racks = 4 }: DataCenterLoaderProps) {
  return (
    <div
      className={cn(
        'relative flex flex-col items-center justify-center gap-5 overflow-hidden rounded-xl py-10',
        className,
      )}
    >
      {/* Grid floor */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.35] dark:opacity-[0.25]"
        style={{
          backgroundImage:
            'linear-gradient(to right, hsl(var(--border)) 1px, transparent 1px), linear-gradient(to bottom, hsl(var(--border)) 1px, transparent 1px)',
          backgroundSize: '28px 28px',
          maskImage: 'radial-gradient(ellipse at center, black 30%, transparent 75%)',
          WebkitMaskImage: 'radial-gradient(ellipse at center, black 30%, transparent 75%)',
        }}
      />

      {/* Racks */}
      <div className="relative flex items-end gap-3">
        {Array.from({ length: racks }).map((_, r) => (
          <div
            key={r}
            className="flex w-14 flex-col gap-1 rounded-md border border-border bg-card p-1.5 shadow-sm"
            style={{ animation: `dc-rack-pulse 2.4s ease-in-out ${r * 0.25}s infinite` }}
          >
            {Array.from({ length: 5 }).map((_, u) => (
              <div
                key={u}
                className="flex h-3 items-center justify-between rounded-sm bg-muted px-1"
              >
                <span className="h-1 w-4 rounded-full bg-border" />
                <span
                  className={cn('h-1.5 w-1.5 rounded-full', LED_COLORS[(r + u) % LED_COLORS.length])}
                  style={{ animation: `dc-led-blink 1.2s steps(2, start) ${((r * 5 + u) % 7) * 0.17}s infinite` }}
                />
              </div>
            ))}
          </div>
        ))}
      </div>

      {/* Scan line */}
      <div className="relative h-1 w-48 overflow-hidden rounded-full bg-muted">
        <div
          className="absolute inset-y-0 w-1/3 rounded-full bg-primary"
          style={{ animation: 'dc-scan 1.4s ease-in-out infinite' }}
        />
      </div>

      {label && <p className="relative text-sm text-muted-foreground">{label}</p>}

      <style>{`
        @keyframes dc-led-blink {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.25; }
        }
        @keyframes dc-rack-pulse {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(-3px); }
        }
        @keyframes dc-scan {
          0% { left: -33%; }
          100% { left: 100%; }
        }
        @media (prefers-reduced-motion: reduce) {
          [style*='dc-led-blink'], [style*='dc-rack-pulse'], [style*='dc-scan'] { animation: none !important; }
        }
      `}</style>
    </div>
  );
}
