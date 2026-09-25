'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { EyeOff, Loader2 } from 'lucide-react';
import { useFeatures } from '@/hooks/use-features';
import { FEATURES, featureForPath } from '@/lib/features';

/**
 * Stops a switched-off module's page from rendering when someone opens its URL directly
 * (bookmark, old link). Pages that cannot be hidden pass straight through.
 */
export function FeatureGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { isEnabled, isLoading } = useFeatures();
  const key = featureForPath(pathname);

  if (!key) return <>{children}</>;
  if (isLoading && !FEATURES[key].default) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (isEnabled(key)) return <>{children}</>;

  const f = FEATURES[key];
  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <div className="max-w-md text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
          <EyeOff className="h-5 w-5 text-muted-foreground" />
        </div>
        <h1 className="text-lg font-semibold text-foreground">{f.label} is switched off</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          It is hidden for your organization. Its data and API keep working, so switching it back on restores everything.
          An admin can do that in Settings → Features.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <Link href="/settings?tab=features" className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">
            Open Features
          </Link>
          <Link href="/dashboard" className="rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-accent">
            Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
