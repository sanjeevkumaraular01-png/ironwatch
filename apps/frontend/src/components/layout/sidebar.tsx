'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import { useFeatures } from '@/hooks/use-features';
import { useAssetStats } from '@/hooks/use-assets';
import type { FeatureKey } from '@/lib/features';
import {
  LayoutDashboard,
  Server,
  Search,
  Cpu,
  Activity,
  Bell,
  CalendarClock,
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
  Building2,
  Plug,
  MapPin,
  Network,
  ClipboardList,
  BookOpen,
  Thermometer,
  Wrench,
  Share2,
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
      { label: 'Locations', href: '/locations', icon: MapPin },
      { label: 'IP Addresses', href: '/ipam', icon: Network },
      { label: 'Network map', href: '/network', icon: Share2 },
      { label: 'Catalog', href: '/catalog', icon: BookOpen },
      { label: 'Customers', href: '/customers', icon: Building2 },
      { label: 'Orders', href: '/services', icon: ClipboardList },
      { label: 'DC Agents', href: '/agents', icon: RadioTower },
      { label: 'Discovery', href: '/discovery', icon: Search, feature: 'discovery' },
      { label: 'IPMI', href: '/ipmi', icon: Cpu, feature: 'ipmi' },
    ],
  },
  {
    title: 'Operations',
    items: [
      { label: 'Monitoring', href: '/monitoring', icon: Activity },
      { label: 'Sensors', href: '/sensors', icon: Thermometer },
      { label: 'Alerts', href: '/alerts', icon: Bell },
      { label: 'Maintenance', href: '/maintenance', icon: CalendarClock },
      { label: 'Firmware', href: '/firmware', icon: HardDrive, feature: 'firmware' },
      { label: 'Console', href: '/console', icon: Monitor, feature: 'kvm' },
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
    title: 'Storage',
    items: [
      { label: 'S3 Workspace', href: '/s3', icon: HardDrive, feature: 's3' },
    ],
  },
  {
    title: 'Administration',
    items: [
      { label: 'Security', href: '/security', icon: ShieldAlert },
      { label: 'Audit', href: '/audit', icon: Shield },
      { label: 'Users', href: '/users', icon: Users },
      { label: 'Integrations', href: '/integrations', icon: Plug },
      { label: 'Tools', href: '/tools', icon: Wrench },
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
  const { data: stats } = useAssetStats();
  const visibleSections = sections
    .map((s) => ({
      ...s,
      items: s.items
        .filter((i) => !i.feature || features[i.feature])
        .map((i) => (i.href === '/alerts' ? { ...i, badge: stats?.activeAlerts } : i)),
    }))
    .filter((s) => s.items.length > 0);

  const isActive = (href: string) => {
    if (href === '/dashboard') return pathname === '/dashboard';
    return pathname.startsWith(href);
  };

  const healthy = stats ? stats.critical === 0 && stats.activeAlerts === 0 : null;

  return (
    <aside
      className={cn(
        'relative z-20 flex flex-col border-r border-sidebar-border bg-sidebar/80 backdrop-blur-xl transition-[width] duration-200',
        collapsed ? 'w-[68px]' : 'w-64',
      )}
    >
      {/* Brand */}
      <div className={cn('flex h-16 items-center px-4', collapsed && 'justify-center px-0')}>
        <Link href="/dashboard" className="group flex items-center gap-3">
          <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-[hsl(252_85%_62%)] glow">
            <ShieldCheck className="h-[18px] w-[18px] text-primary-foreground" />
          </div>
          {!collapsed && (
            <span className="flex flex-col leading-none">
              <span className="text-[10px] font-semibold uppercase tracking-[0.22em] text-muted-foreground">Webyne</span>
              <span className="mt-1 text-[15px] font-bold tracking-tight text-foreground">IronWatch</span>
            </span>
          )}
        </Link>
      </div>

      {/* Fleet status */}
      {!collapsed && stats && (
        <Link
          href="/alerts"
          className={cn(
            'mx-3 mb-2 flex items-center gap-2.5 rounded-xl border px-3 py-2 text-xs transition-colors',
            healthy
              ? 'border-emerald-500/20 bg-emerald-500/[0.06] text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400'
              : 'border-red-500/25 bg-red-500/[0.07] text-red-600 hover:bg-red-500/10 dark:text-red-400',
          )}
        >
          <span className={cn('live-dot h-2 w-2 rounded-full', healthy ? 'bg-emerald-500 text-emerald-500' : 'bg-red-500 text-red-500')} />
          <span className="font-medium">{healthy ? 'All systems normal' : `${stats.activeAlerts} open alert${stats.activeAlerts === 1 ? '' : 's'}`}</span>
          <span className="ml-auto tabular-nums text-muted-foreground">
            {stats.online}/{stats.total}
          </span>
        </Link>
      )}

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-2 pb-3">
        {visibleSections.map((section, si) => (
          <div key={si} className="mb-1">
            {section.title && !collapsed && (
              <p className="mb-1 mt-3 px-3 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground/70">{section.title}</p>
            )}
            {section.title && collapsed && <div className="mx-3 my-2 h-px bg-sidebar-border" />}
            {section.items.map((item) => {
              const active = isActive(item.href);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={collapsed ? item.label : undefined}
                  className={cn(
                    'group relative flex items-center gap-3 rounded-lg px-3 py-2 text-[13.5px] transition-all',
                    active
                      ? 'bg-gradient-to-r from-primary/15 to-primary/[0.02] font-medium text-foreground'
                      : 'text-muted-foreground hover:bg-sidebar-accent/70 hover:text-foreground',
                    collapsed && 'justify-center px-0',
                  )}
                >
                  {active && <span className="absolute inset-y-1.5 left-0 w-[3px] rounded-r-full bg-primary shadow-[0_0_12px_hsl(var(--glow))]" />}
                  <Icon className={cn('h-[18px] w-[18px] shrink-0 transition-colors', active ? 'text-primary drop-shadow-[0_0_6px_hsl(var(--glow)/0.7)]' : 'group-hover:text-foreground')} />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                  {item.badge !== undefined && item.badge > 0 && (
                    <span
                      className={cn(
                        'rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white shadow-[0_0_10px_hsl(0_84%_60%/0.6)]',
                        collapsed ? 'absolute right-2 top-1' : 'ml-auto',
                      )}
                    >
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Collapse toggle */}
      <div className="border-t border-sidebar-border p-2">
        <button
          onClick={onToggle}
          className={cn(
            'flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground',
            collapsed && 'justify-center px-0',
          )}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? (
            <ChevronRight className="h-4 w-4" />
          ) : (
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
