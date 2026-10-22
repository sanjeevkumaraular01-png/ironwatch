'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { AlertOctagon, AlertTriangle, CheckCircle2, ChevronDown, Info, ShieldCheck } from 'lucide-react';
import { apiGet } from '@/lib/api';
import { cn } from '@/lib/utils';

interface Check {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  ok: boolean;
  title: string;
  detail: string;
  href?: string;
  items?: string[];
}

const ICON = { critical: AlertOctagon, warning: AlertTriangle, info: Info } as const;
const TONE = { critical: 'text-red-400', warning: 'text-amber-400', info: 'text-sky-400' } as const;

/** Security checklist (admins): serious threats first, each with what to do. */
export function SecurityChecklist() {
  const { data, isError } = useQuery({ queryKey: ['security-checklist'], queryFn: () => apiGet<{ checks: Check[]; serious: number; warnings: number; score: number }>('/system/checklist'), retry: false });
  const [open, setOpen] = useState<string | null>(null);
  if (isError || !data) return null;
  const scoreTone = data.score >= 85 ? 'text-emerald-400' : data.score >= 60 ? 'text-amber-400' : 'text-red-400';
  return (
    <section id="checklist" className="rounded-2xl border border-border bg-card p-5">
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <span className={cn('text-4xl font-bold tabular-nums', scoreTone)}>{data.score}</span>
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck className="h-4 w-4 text-primary" /> Security checklist
          </h2>
          <p className="text-xs text-muted-foreground">
            {data.serious ? `${data.serious} serious threat${data.serious === 1 ? '' : 's'}` : 'No serious threats'}
            {data.warnings ? ` · ${data.warnings} warning${data.warnings === 1 ? '' : 's'}` : ''} · score out of 100
          </p>
        </div>
      </div>
      <ul className="space-y-2">
        {data.checks.map((c) => {
          const Icon = c.ok ? CheckCircle2 : ICON[c.severity];
          const expanded = open === c.id;
          return (
            <li key={c.id} className={cn('rounded-xl border', c.ok ? 'border-border/60' : c.severity === 'critical' ? 'border-red-500/40 bg-red-500/5' : c.severity === 'warning' ? 'border-amber-500/30 bg-amber-500/5' : 'border-border')}>
              <button type="button" onClick={() => setOpen(expanded ? null : c.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
                <Icon className={cn('h-4 w-4 shrink-0', c.ok ? 'text-emerald-400' : TONE[c.severity])} />
                <span className={cn('flex-1 text-sm', c.ok ? 'text-muted-foreground' : 'font-medium text-foreground')}>{c.title}</span>
                <ChevronDown className={cn('h-4 w-4 text-muted-foreground transition-transform', expanded && 'rotate-180')} />
              </button>
              {expanded && (
                <div className="space-y-2 border-t border-border/60 px-4 py-3 text-sm text-muted-foreground">
                  <p>{c.detail}</p>
                  {!!c.items?.length && (
                    <ul className="list-disc space-y-0.5 pl-5 text-xs">
                      {c.items.slice(0, 20).map((i) => (
                        <li key={i}>{i}</li>
                      ))}
                      {c.items.length > 20 && <li>and {c.items.length - 20} more</li>}
                    </ul>
                  )}
                  {c.href && !c.ok && (
                    <Link href={c.href} className="inline-block text-primary hover:underline">
                      Fix it →
                    </Link>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The dashboard banner, like a smoke alarm: only when something serious is open. */
export function SecurityBanner({ serious, warnings }: { serious: number; warnings: number }) {
  if (!serious && !warnings) return null;
  return (
    <Link
      href="/security#checklist"
      className={cn('flex flex-wrap items-center gap-3 rounded-2xl border px-5 py-4 transition-colors', serious ? 'border-red-500/40 bg-red-500/10 hover:bg-red-500/15' : 'border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/15')}
    >
      <ShieldCheck className={cn('h-6 w-6 shrink-0', serious ? 'text-red-400' : 'text-amber-400')} />
      <span className="flex-1">
        <span className="block font-semibold text-foreground">Make IronWatch safer</span>
        <span className="text-sm text-muted-foreground">
          {serious ? (
            <>
              There {serious === 1 ? 'is' : 'are'} <span className="font-semibold text-red-300">{serious} serious threat{serious === 1 ? '' : 's'}</span>
            </>
          ) : (
            'No serious threats'
          )}
          {warnings ? ` and ${warnings} warning${warnings === 1 ? '' : 's'}` : ''}.
        </span>
      </span>
      <span className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">Review the checklist</span>
    </Link>
  );
}
