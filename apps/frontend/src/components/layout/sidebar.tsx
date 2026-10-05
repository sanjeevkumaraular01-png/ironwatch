'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import { useFeatures } from '@/hooks/use-features';
import type { FeatureKey } from '@/lib/features';
import {
  LayoutDashboard,
  Server,
  Search,
  Cpu,
  Activity,
  Bell,
  HardDrive,
  Monitor,
  Disc,
  Cloud,
  Database,
  Shield,
  Settings,
  Users,
  ChevronLeft,
  ChevronRight,
  ShieldCheck,
  ShieldAlert,
  RadioTower,
  Boxes,
} from 'lucide-react';

export interface SidebarItem {
  label: string;
  href: string;
  icon: React.ElementType;
  badge?: number;
  /** Hidden when this module is switched off in Settings → Features */
  feature?: FeatureKey;
}

export interface SidebarSection {
  title?: string;
  items: SidebarItem[];
}

const sections: SidebarSection[] = [
  {
    items: [
      { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
    ],
  },
  {
    title: 'Infrastructure',
    items: [
      { label: 'Assets', href: '/assets', icon: Server },
      { label: 'Inventory', href: '/inventory', icon: Boxes },
      { label: 'DC Agents', href: '/agents', icon: RadioTower },
      { label: 'Discovery', href: '/discovery', icon: Search, feature: 'discovery' },
      { label: 'IPMI', href: '/ipmi', icon: Cpu, feature: 'ipmi' },
    ],
  },
  {
    title: 'Operations',
    items: [
      { label: 'Monitoring', href: '/monitoring', icon: Activity },
      { label: 'Alerts', href: '/alerts', icon: Bell },
      { label: 'Firmware', href: '/firmware', icon: HardDrive, feature: 'firmware' },
      { label: 'KVM', href: '/kvm', icon: Monitor, feature: 'kvm' },
      { label: 'Virtual Media', href: '/virtual-media', icon: Disc, feature: 'virtualMedia' },
    ],
  },
  {
    title: 'Virtualization',
    items: [
      { label: 'VMware', href: '/vmware', icon: Cloud, feature: 'vmware' },
      { label: 'Proxmox', href: '/proxmox', icon: Database, feature: 'proxmox' },
    ],
  },
  {
    title: 'Administration',
    items: [
      { label: 'Security', href: '/security', icon: ShieldAlert },
      { label: 'Audit', href: '/audit', icon: Shield },
      { label: 'Users', href: '/users', icon: Users },
      { label: 'Settings', href: '/settings', icon: Settings },
    ],
  },
];

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
}

export function Sidebar({ collapsed, onToggle }: SidebarProps) {
  const pathname = usePathname();
  const { features } = useFeatures();
  const visibleSections = sections
    .map((s) => ({ ...s, items: s.items.filter((i) => !i.feature || features[i.feature]) }))
    .filter((s) => s.items.length > 0);

  const isActive = (href: string) => {
    if (href === '/dashboard') return pathname === '/dashboard';
    return pathname.startsWith(href);
  };

  return (
    <aside
      className={cn(
        'relative flex flex-col border-r border-border bg-card transition-all duration-200',
        collapsed ? 'w-16' : 'w-60',
      )}
    >
      {/* Logo */}
      <div className={cn('flex h-14 items-center border-b border-border px-4', collapsed && 'justify-center px-0')}>
        <Link href="/dashboard" className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary">
            <ShieldCheck className="h-4 w-4 text-primary-foreground" />
          </div>
          {!collapsed && (
            <span className="flex flex-col leading-none">
              <span className="text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">Webyne</span>
              <span className="mt-0.5 text-sm font-semibold tracking-tight text-foreground">IronWatch</span>
            </span>
          )}
        </Link>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto py-2">
        {visibleSections.map((section, si) => (
          <div key={si} className="mb-1">
            {section.title && !collapsed && (
              <p className="mb-1 px-4 pt-3 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                {section.title}
              </p>
            )}
            {section.items.map((item) => {
              const active = isActive(item.href);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={collapsed ? item.label : undefined}
                  className={cn(
                    'group relative mx-2 flex items-center gap-3 rounded-md px-2.5 py-2 text-sm transition-colors',
                    active
                      ? 'bg-primary/10 text-primary font-medium'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                    collapsed && 'justify-center px-0',
                  )}
                >
                  <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-primary' : '')} />
                  {!collapsed && <span>{item.label}</span>}
                  {item.badge !== undefined && item.badge > 0 && !collapsed && (
                    <span className="ml-auto rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  )}
                  {active && (
                    <span className="absolute inset-y-0 left-0 w-0.5 rounded-r-full bg-primary" />
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Collapse toggle */}
      <div className="border-t border-border p-2">
        <button
          onClick={onToggle}
          className={cn(
            'flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
            collapsed && 'justify-center px-0',
          )}
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : (
            <>
              <ChevronLeft className="h-4 w-4" />
              <span>Collapse</span>
            </>
          )}
        </button>
      </div>
    </aside>
  );
}
