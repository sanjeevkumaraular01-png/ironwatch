'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Activity, LogOut, Server, ShieldCheck, UserRound } from 'lucide-react';
import { useAuthStore } from '@/stores/auth.store';
import { usePortalMe } from '@/components/portal/portal-shared';
import { BlockedBanner } from '@/components/layout/blocked-banner';
import { cn } from '@/lib/utils';

/** The customer portal: a customer's own servers, nothing of the staff console. */
export default function PortalLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const hydrated = useAuthStore((s) => s.hasHydrated);
  const clearAuth = useAuthStore((s) => s.clearAuth);
  const { data: me } = usePortalMe();

  useEffect(() => {
    if (hydrated && !isAuthenticated) router.replace('/login?callbackUrl=/portal');
  }, [hydrated, isAuthenticated, router]);

  if (!hydrated || !isAuthenticated) return null;

  const nav = [
    { href: '/portal', label: 'My servers', icon: Server },
    { href: '/portal/uptime', label: 'Uptime', icon: Activity },
    { href: '/portal/account', label: 'Account & security', icon: UserRound },
  ];

  return (
    <div className="dark min-h-screen bg-background text-foreground">
      <BlockedBanner />
      <header className="sticky top-0 z-30 border-b border-border/70 bg-background/70 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4">
          <Link href="/portal" className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-[hsl(252_85%_62%)] glow">
              <ShieldCheck className="h-[18px] w-[18px] text-primary-foreground" />
            </span>
            <span className="leading-none">
              <span className="block text-[10px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">{me?.provider ?? 'Webyne'}</span>
              <span className="mt-1 block text-[15px] font-bold">Customer portal</span>
            </span>
          </Link>
          <nav className="ml-4 hidden gap-1 sm:flex">
            {nav.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                className={cn(
                  'inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors',
                  pathname === n.href ? 'bg-primary/10 font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <n.icon className="h-4 w-4" /> {n.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden text-right text-xs sm:block">
              <span className="block font-medium text-foreground">{me?.customer?.name ?? me?.username}</span>
              <span className="text-muted-foreground">{me?.email}</span>
            </span>
            <button
              onClick={async () => {
                await clearAuth();
                router.push('/login');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm text-muted-foreground hover:text-foreground"
            >
              <LogOut className="h-4 w-4" /> Sign out
            </button>
          </div>
        </div>
        <nav className="flex gap-1 px-4 pb-2 sm:hidden">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} className={cn('rounded-lg px-3 py-1.5 text-sm', pathname === n.href ? 'bg-primary/10 text-foreground' : 'text-muted-foreground')}>
              {n.label}
            </Link>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 md:py-8">{children}</main>
    </div>
  );
}
