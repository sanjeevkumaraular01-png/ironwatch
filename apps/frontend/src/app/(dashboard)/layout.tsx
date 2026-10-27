'use client';

import { useState, useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuthStore, useCurrentOrg } from '@/stores/auth.store';
import { Sidebar } from '@/components/layout/sidebar';
import { Header } from '@/components/layout/header';
import { FeatureGate } from '@/components/layout/feature-gate';
import { useSocket } from '@/hooks/use-socket';
import { cn } from '@/lib/utils';
import { BlockedBanner } from '@/components/layout/blocked-banner';
import { MobileNav } from '@/components/layout/mobile-nav';
import { AlertSoundWatcher } from '@/components/layout/alert-sound';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  // Set by the persist middleware's onRehydrateStorage once localStorage has been read;
  // redirecting before that would bounce every deep link (and every reload) to /login.
  const hydrated = useAuthStore((s) => s.hasHydrated);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Connect socket for real-time updates
  useSocket();

  const currentOrg = useCurrentOrg();
  const isCustomer = currentOrg?.role === 'CUSTOMER';

  useEffect(() => {
    if (hydrated && !isAuthenticated) {
      router.replace('/login');
    } else if (hydrated && isCustomer) {
      // Customers have no staff console; the API refuses them there anyway
      router.replace('/portal');
    }
  }, [hydrated, isAuthenticated, isCustomer, router]);

  // The phone menu closes once a page is chosen
  useEffect(() => setMobileSidebarOpen(false), [pathname]);

  if (!hydrated || !isAuthenticated || isCustomer) {
    return null;
  }

  return (
    <div className="flex h-screen overflow-hidden">
      {/* Desktop sidebar */}
      <div className="hidden md:flex">
        <Sidebar
          collapsed={sidebarCollapsed}
          onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
        />
      </div>

      {/* Mobile sidebar overlay */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-background/80 backdrop-blur-sm md:hidden"
          onClick={() => setMobileSidebarOpen(false)}
        />
      )}
      <div
        className={cn(
          'fixed inset-y-0 left-0 z-50 md:hidden transition-transform duration-200',
          mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <Sidebar
          collapsed={false}
          onToggle={() => setMobileSidebarOpen(false)}
        />
      </div>

      {/* Main content */}
      <div className="flex flex-1 flex-col overflow-hidden">
        <BlockedBanner />
        <Header
          onMenuClick={() => setMobileSidebarOpen(!mobileSidebarOpen)}
        />
        <main className="flex-1 overflow-y-auto p-4 pb-24 md:p-6 lg:p-8">
          {/* Each page fades in when you open it */}
          <div key={pathname} className="page-enter">
            <FeatureGate>{children}</FeatureGate>
          </div>
        </main>
      </div>
      <MobileNav onMore={() => setMobileSidebarOpen(true)} />
      <AlertSoundWatcher />
    </div>
  );
}
