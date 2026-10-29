'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import * as Dialog from '@radix-ui/react-dialog';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  Bell,
  Boxes,
  CornerDownLeft,
  Cpu,
  FileText,
  Gauge,
  HardDrive,
  LayoutDashboard,
  Monitor,
  RadioTower,
  Search,
  Server,
  Settings,
  Shield,
  ShieldAlert,
  Users,
  Plug,
  MapPin,
  Network,
  ClipboardList,
  BookOpen,
  Thermometer,
  Wrench,
} from 'lucide-react';
import { apiGet } from '@/lib/api';
import { cn } from '@/lib/utils';

const PAGES = [
  { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
  { label: 'Assets', href: '/assets', icon: Server },
  { label: 'Inventory overview', href: '/inventory', icon: Boxes },
  { label: 'Asset explorer', href: '/inventory/explorer', icon: Boxes },
  { label: 'Customers', href: '/customers', icon: Users },
  { label: 'Locations and racks', href: '/locations', icon: MapPin },
  { label: 'IP addresses (IPAM)', href: '/ipam', icon: Network },
  { label: 'Network map: which server is on which switch port', href: '/network', icon: Network },
  { label: 'Notifications: everything IronWatch sent', href: '/notifications', icon: Bell },
  { label: 'Orders and services', href: '/services', icon: ClipboardList },
  { label: 'Catalog: models, custom fields, tags', href: '/catalog', icon: BookOpen },
  { label: 'Sensors: temperature, fans, power', href: '/sensors', icon: Thermometer },
  { label: 'Tools: system jobs and error logs', href: '/tools', icon: Wrench },
  { label: 'Integrations (API keys, WHMCS)', href: '/integrations', icon: Plug },
  { label: 'Report center', href: '/inventory/reports', icon: FileText },
  { label: 'Capacity planning', href: '/inventory/capacity', icon: Gauge },
  { label: "Console: open a server's screen", href: '/console', icon: Monitor },
  { label: 'IPMI / power', href: '/ipmi', icon: Cpu },
  { label: 'Monitoring', href: '/monitoring', icon: Activity },
  { label: 'Alerts', href: '/alerts', icon: Bell },
  { label: 'Firmware', href: '/firmware', icon: HardDrive },
  { label: 'DC agents', href: '/agents', icon: RadioTower },
  { label: 'Security', href: '/security', icon: ShieldAlert },
  { label: 'Audit log', href: '/audit', icon: Shield },
  { label: 'Users', href: '/users', icon: Users },
  { label: 'Settings', href: '/settings', icon: Settings },
];

interface AssetHit {
  id: string;
  hostname: string;
  ipAddress?: string | null;
  ipmiAddress?: string | null;
  vendor?: string | null;
  model?: string | null;
  status?: string;
}

type Result = { kind: 'page'; label: string; href: string; icon: React.ElementType } | { kind: 'server'; asset: AssetHit; href: string };

const STATUS_DOT: Record<string, string> = {
  ONLINE: 'bg-emerald-500',
  OFFLINE: 'bg-slate-500',
  DEGRADED: 'bg-amber-500',
  CRITICAL: 'bg-red-500',
  MAINTENANCE: 'bg-indigo-500',
};

/** Ctrl/⌘+K: jump to any page or find a server by name, IP, serial or model. */
export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 180);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (!open) {
      setQ('');
      setIndex(0);
    }
  }, [open]);

  const { data: servers, isFetching } = useQuery({
    queryKey: ['palette-assets', debounced],
    queryFn: () => apiGet<{ items: AssetHit[] }>('/assets', { search: debounced, limit: 8 }),
    enabled: open && debounced.length >= 2,
    staleTime: 15_000,
  });

  const results: Result[] = useMemo(() => {
    const term = q.trim().toLowerCase();
    const pages = PAGES.filter((p) => !term || p.label.toLowerCase().includes(term)).map((p) => ({ kind: 'page' as const, ...p }));
    const hits = term.length >= 2 ? (servers?.items ?? []).map((a) => ({ kind: 'server' as const, asset: a, href: `/assets/${a.id}` })) : [];
    return [...hits, ...pages].slice(0, 14);
  }, [q, servers]);

  useEffect(() => setIndex(0), [debounced]);

  const go = (r: Result | undefined) => {
    if (!r) return;
    onOpenChange(false);
    router.push(r.href);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setIndex((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      go(results[index]);
    }
  };

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [index]);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-background/60 backdrop-blur-sm" />
        <Dialog.Content
          className="fixed left-1/2 top-[14vh] z-50 w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-2xl border border-border bg-popover shadow-2xl glow"
          onKeyDown={onKey}
        >
          <Dialog.Title className="sr-only">Search IronWatch</Dialog.Title>
          <div className="flex items-center gap-3 border-b border-border px-4">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
            <input
              id="command-search"
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search servers by name, IP, serial or model… or a page"
              className="h-14 w-full bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-foreground"
            />
            {isFetching && <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-primary border-t-transparent" />}
          </div>
          <div ref={listRef} className="max-h-[52vh] overflow-y-auto p-2">
            {results.length === 0 && <p className="px-3 py-8 text-center text-sm text-muted-foreground">Nothing matches “{q}”.</p>}
            {results.map((r, i) => {
              const active = i === index;
              const first = i === 0 || results[i - 1].kind !== r.kind;
              return (
                <div key={r.href}>
                  {first && (
                    <p className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground/70">
                      {r.kind === 'server' ? 'Servers' : 'Go to'}
                    </p>
                  )}
                  <button
                    data-index={i}
                    onMouseMove={() => setIndex(i)}
                    onClick={() => go(r)}
                    className={cn('flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm', active ? 'bg-primary/12 text-foreground' : 'text-muted-foreground')}
                    style={active ? { backgroundColor: 'hsl(var(--primary) / 0.12)' } : undefined}
                  >
                    {r.kind === 'page' ? (
                      <r.icon className={cn('h-4 w-4 shrink-0', active && 'text-primary')} />
                    ) : (
                      <span className={cn('h-2 w-2 shrink-0 rounded-full', STATUS_DOT[r.asset.status ?? ''] ?? 'bg-slate-500')} />
                    )}
                    {r.kind === 'page' ? (
                      <span className="flex-1 text-foreground">{r.label}</span>
                    ) : (
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-foreground">{r.asset.hostname}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {[r.asset.ipmiAddress || r.asset.ipAddress, [r.asset.vendor, r.asset.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                    )}
                    {active && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                  </button>
                </div>
              );
            })}
          </div>
          <div className="flex items-center gap-4 border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
            <span>
              <kbd className="rounded border border-border px-1">↑</kbd> <kbd className="rounded border border-border px-1">↓</kbd> move
            </span>
            <span>
              <kbd className="rounded border border-border px-1">Enter</kbd> open
            </span>
            <span>
              <kbd className="rounded border border-border px-1">Esc</kbd> close
            </span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
