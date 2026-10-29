'use client';

import { QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { ThemeProvider } from 'next-themes';
import { AndroidSync } from '@/components/layout/android-sync';
import { Toaster } from 'sonner';
import { getQueryClient } from '@/lib/query-client';
import { EffectsBoot } from '@/components/layout/effects-mode';
import { useEffect } from 'react';
import { bootPwa } from '@/lib/pwa';

/** Installable app: service worker, install prompt, push notifications. */
function PwaBoot() {
  useEffect(() => bootPwa(), []);
  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const queryClient = getQueryClient();

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider
        attribute="class"
        defaultTheme="dark"
        enableSystem
        disableTransitionOnChange
      >
        <EffectsBoot />
        <PwaBoot />
        <AndroidSync />
        {children}
        <Toaster
          position="top-right"
          richColors
          closeButton
          expand={false}
          duration={4000}
          toastOptions={{
            classNames: {
              toast: 'font-sans',
            },
          }}
        />
      </ThemeProvider>
      {process.env.NODE_ENV === 'development' && (
        <ReactQueryDevtools initialIsOpen={false} buttonPosition="bottom-right" />
      )}
    </QueryClientProvider>
  );
}
