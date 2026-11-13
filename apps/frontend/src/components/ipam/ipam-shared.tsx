'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { cn } from '@/lib/utils';

export const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

export const PURPOSE: Record<string, string> = { public: 'Public', private: 'Private', management: 'Management', ipmi: 'BMC / IPMI' };

/** One ARP sighting of an address */
export interface MacSighting {
  mac: string;
  /** Maker from the MAC prefix (built-in list of data-centre makers), or null */
  vendor: string | null;
  lastSeenAt: string;
  sources: Array<{ kind: string; name: string | null; interface: string | null; vlan: number | null; lastSeenAt: string }>;
}

export interface UnknownDevice {
  address: string;
  subnet: { id: string; cidr: string; name: string | null; purpose: string | null } | null;
  firstSeenAt: string;
  lastSeenAt: string;
  macs: MacSighting[];
  scan: { type: string | null; family: string | null; confidence: string | null; vendor: string | null; model: string | null; hostname: string | null; openPorts: number[]; online: boolean; at: string } | null;
}

export const useUnknownDevices = () => useQuery({ queryKey: ['ipam-unknown'], queryFn: () => apiGet<UnknownDevice[]>('/ipam/unknown'), retry: false });

export const seenBy = (m: MacSighting) => m.sources.map((src) => `${src.kind === 'switch' ? 'switch' : 'agent'} ${src.name ?? ''}${src.interface ? ` · ${src.interface}` : ''}${src.vlan ? ` · VLAN ${src.vlan}` : ''}`.trim()).join('; ');

/** Blocks | Unknown devices */
export function IpamTabs() {
  const pathname = usePathname();
  const { data } = useUnknownDevices();
  const tabs = [
    { href: '/ipam', label: 'Blocks', active: pathname === '/ipam' || /^\/ipam\/(?!unknown)/.test(pathname) },
    { href: '/ipam/unknown', label: 'Unknown devices', active: pathname.startsWith('/ipam/unknown'), count: data?.length },
  ];
  return (
    <nav className="flex gap-1 rounded-lg border border-border bg-card p-1 text-sm" aria-label="IP address pages">
      {tabs.map((t) => (
        <Link key={t.href} href={t.href} className={cn('inline-flex items-center gap-2 rounded-md px-3 py-1.5 transition-colors', t.active ? 'bg-primary/15 font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}>
          {t.label}
          {t.count !== undefined && t.count > 0 && <span className="rounded-full bg-rose-500/20 px-1.5 text-[11px] font-semibold tabular-nums text-rose-300">{t.count}</span>}
        </Link>
      ))}
    </nav>
  );
}
