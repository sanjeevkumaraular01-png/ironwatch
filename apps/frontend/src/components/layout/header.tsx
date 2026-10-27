'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CommandPalette } from './command-palette';
import { EffectsToggle } from './effects-mode';
import { AlertSoundToggle } from '@/components/layout/alert-sound';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Avatar from '@radix-ui/react-avatar';
import { useAuthStore, useCurrentUser, useCurrentOrg } from '@/stores/auth.store';
import { useRecentAlerts } from '@/hooks/use-alerts';
import { useTheme } from 'next-themes';
import {
  Bell,
  Menu,
  Sun,
  Moon,
  LogOut,
  User,
  Settings,
  ChevronDown,
  Check,
  AlertTriangle,
  Search,
} from 'lucide-react';
import { SeverityBadge } from '@/components/ui/severity-badge';
import { formatDistanceToNow } from 'date-fns';
import Link from 'next/link';

interface HeaderProps {
  onMenuClick: () => void;
  breadcrumb?: { label: string; href?: string }[];
}

export function Header({ onMenuClick, breadcrumb }: HeaderProps) {
  const router = useRouter();
  const user = useCurrentUser();
  const currentOrg = useCurrentOrg();
  const { organizations, setCurrentOrg, clearAuth } = useAuthStore();
  const { theme, setTheme } = useTheme();
  const [notifOpen, setNotifOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Ctrl+K / ⌘K opens search from anywhere
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const { data: alertsData } = useRecentAlerts(5);
  const alerts = alertsData?.items ?? [];
  const unreadCount = alerts.filter((a) => a.status === 'OPEN').length;

  const initials = user
    ? `${user.firstName?.[0] ?? ''}${user.lastName?.[0] ?? ''}`.toUpperCase() || user.username?.[0]?.toUpperCase() || '?'
    : '?';

  const handleLogout = async () => {
    await clearAuth();
    router.push('/login');
  };

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-border/70 bg-background/60 px-4 backdrop-blur-xl md:px-6">
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      {/* Mobile menu button */}
      <button
        onClick={onMenuClick}
        className="mr-3 rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground md:hidden"
      >
        <Menu className="h-5 w-5" />
      </button>

      {/* Breadcrumb */}
      {breadcrumb && breadcrumb.length > 0 && (
        <nav className="hidden items-center gap-1 text-sm text-muted-foreground md:flex">
          {breadcrumb.map((crumb, i) => (
            <span key={i} className="flex items-center gap-1">
              {i > 0 && <span className="text-border">/</span>}
              {crumb.href ? (
                <Link href={crumb.href} className="hover:text-foreground transition-colors">
                  {crumb.label}
                </Link>
              ) : (
                <span className={i === breadcrumb.length - 1 ? 'text-foreground font-medium' : ''}>
                  {crumb.label}
                </span>
              )}
            </span>
          ))}
        </nav>
      )}

      <button
        onClick={() => setPaletteOpen(true)}
        className="group hidden h-10 w-full max-w-md items-center gap-2.5 rounded-xl border border-border bg-card/60 px-3 text-sm text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground sm:flex"
      >
        <Search className="h-4 w-4 shrink-0" />
        <span className="truncate">Search servers, IPs, serials…</span>
        <kbd className="ml-auto hidden shrink-0 rounded-md border border-border bg-background/60 px-1.5 py-0.5 font-mono text-[10px] sm:inline">Ctrl K</kbd>
      </button>

      <div className="ml-auto flex items-center gap-1.5">
        <button onClick={() => setPaletteOpen(true)} className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground sm:hidden" aria-label="Search">
          <Search className="h-4 w-4" />
        </button>
        {/* Org switcher */}
        {organizations.length > 1 && (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button className="flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-sm text-foreground hover:bg-accent transition-colors">
                {currentOrg?.name ?? 'Select Org'}
                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                className="z-50 min-w-[180px] rounded-lg border border-border bg-popover p-1 shadow-lg"
                align="end"
                sideOffset={8}
              >
                {organizations.map((org) => (
                  <DropdownMenu.Item
                    key={org.id}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-sm text-foreground outline-none hover:bg-accent"
                    onSelect={() => setCurrentOrg(org.id)}
                  >
                    {org.id === currentOrg?.id && <Check className="h-3.5 w-3.5 text-primary" />}
                    <span className={org.id === currentOrg?.id ? '' : 'pl-5'}>{org.name}</span>
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        )}

        <EffectsToggle />

        <AlertSoundToggle />

        {/* Theme toggle */}
        <button
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          title="Toggle theme"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>

        {/* Notifications */}
        <DropdownMenu.Root open={notifOpen} onOpenChange={setNotifOpen}>
          <DropdownMenu.Trigger asChild>
            <button className="relative rounded-lg p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[9px] font-bold text-white shadow-[0_0_10px_hsl(0_84%_60%/0.7)]">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              className="z-50 w-80 rounded-lg border border-border bg-popover shadow-lg"
              align="end"
              sideOffset={8}
            >
              <div className="flex items-center justify-between border-b border-border p-3">
                <span className="text-sm font-semibold">Notifications</span>
                {unreadCount > 0 && (
                  <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-xs font-medium text-red-500">
                    {unreadCount} open
                  </span>
                )}
              </div>
              <div className="max-h-72 overflow-y-auto">
                {alerts.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
                    <Bell className="mb-2 h-6 w-6 opacity-50" />
                    <p className="text-sm">No recent alerts</p>
                  </div>
                ) : (
                  alerts.map((alert) => (
                    <DropdownMenu.Item
                      key={alert.id}
                      className="flex flex-col gap-1 border-b border-border p-3 outline-none last:border-0 hover:bg-accent cursor-pointer"
                      onSelect={() => { setNotifOpen(false); router.push('/alerts'); }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-yellow-500" />
                          <span className="truncate text-sm font-medium">{alert.ruleName}</span>
                        </div>
                        <SeverityBadge severity={alert.severity} showIcon={false} />
                      </div>
                      <p className="text-xs text-muted-foreground">{alert.assetHostname}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatDistanceToNow(new Date(alert.createdAt), { addSuffix: true })}
                      </p>
                    </DropdownMenu.Item>
                  ))
                )}
              </div>
              <div className="border-t border-border p-2">
                <Link
                  href="/alerts"
                  className="flex w-full items-center justify-center rounded-md px-3 py-1.5 text-sm text-primary hover:bg-accent transition-colors"
                  onClick={() => setNotifOpen(false)}
                >
                  View all alerts
                </Link>
              </div>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>

        {/* User menu */}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button className="flex items-center gap-2 rounded-md p-1 hover:bg-accent transition-colors">
              <Avatar.Root className="h-8 w-8 overflow-hidden rounded-full bg-primary/10 ring-2 ring-primary/30">
                <Avatar.Image src={user?.avatarUrl ?? ''} alt={user?.username ?? ''} />
                <Avatar.Fallback className="flex h-full w-full items-center justify-center bg-gradient-to-br from-primary to-[hsl(252_85%_62%)] text-[11px] font-bold text-primary-foreground">
                  {initials}
                </Avatar.Fallback>
              </Avatar.Root>
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              className="z-50 min-w-[200px] rounded-lg border border-border bg-popover p-1 shadow-lg"
              align="end"
              sideOffset={8}
            >
              <div className="border-b border-border px-3 py-2.5">
                <p className="text-sm font-medium text-foreground">
                  {user?.firstName && user?.lastName ? `${user.firstName} ${user.lastName}` : user?.username}
                </p>
                <p className="text-xs text-muted-foreground">{user?.email}</p>
              </div>
              <DropdownMenu.Item
                className="flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm text-foreground outline-none hover:bg-accent"
                onSelect={() => router.push('/settings')}
              >
                <User className="h-4 w-4 text-muted-foreground" />
                Profile
              </DropdownMenu.Item>
              <DropdownMenu.Item
                className="flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm text-foreground outline-none hover:bg-accent"
                onSelect={() => router.push('/settings')}
              >
                <Settings className="h-4 w-4 text-muted-foreground" />
                Settings
              </DropdownMenu.Item>
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              <DropdownMenu.Item
                className="flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm text-red-500 outline-none hover:bg-red-500/10"
                onSelect={handleLogout}
              >
                <LogOut className="h-4 w-4" />
                Sign out
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </header>
  );
}
