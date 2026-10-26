'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Bell, LayoutDashboard, MapPin, Menu, Server } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAssetStats } from '@/hooks/use-assets';

const ITEMS = [
  { label: 'Home', href: '/dashboard', icon: LayoutDashboard },
  { label: 'Alerts', href: '/alerts', icon: Bell },
  { label: 'Servers', href: '/assets', icon: Server },
  { label: 'Locations', href: '/locations', icon: MapPin },
];

/** Phone navigation: the four places people open most, thumb-reachable; "More" opens the full menu. */
export function MobileNav({ onMore }: { onMore: () => void }) {
  const pathname = usePathname();
  const { data: stats } = useAssetStats();
  const alerts = stats?.activeAlerts ?? 0;
  const active = (href: string) => (href === '/dashboard' ? pathname === '/dashboard' : pathname.startsWith(href));

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border/70 bg-background/85 backdrop-blur-xl md:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <ul className="grid grid-cols-5">
        {ITEMS.map(({ label, href, icon: Icon }) => (
          <li key={href}>
            <Link
              href={href}
              className={cn(
                'relative flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors',
                active(href) ? 'text-primary' : 'text-muted-foreground',
              )}
            >
              {active(href) && <span className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-primary shadow-[0_0_8px_hsl(var(--primary))]" />}
              <span className="relative">
                <Icon className="h-5 w-5" />
                {href === '/alerts' && alerts > 0 && (
                  <span className="absolute -right-2.5 -top-1.5 min-w-[18px] rounded-full bg-red-500 px-1 text-center text-[10px] font-bold leading-[18px] text-white">
                    {alerts > 99 ? '99+' : alerts}
                  </span>
                )}
              </span>
              {label}
            </Link>
          </li>
        ))}
        <li>
          <button onClick={onMore} className="flex h-14 w-full flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-muted-foreground">
            <Menu className="h-5 w-5" />
            More
          </button>
        </li>
      </ul>
    </nav>
  );
}
