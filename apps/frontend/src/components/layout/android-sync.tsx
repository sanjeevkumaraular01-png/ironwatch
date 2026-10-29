'use client';

import { useEffect } from 'react';
import { useTheme } from 'next-themes';
import { android } from '@/lib/android';

/** Inside the Android app: the phone's status and navigation bars take the page's light or dark colours. */
export function AndroidSync() {
  const { resolvedTheme } = useTheme();
  useEffect(() => {
    if (resolvedTheme === 'light' || resolvedTheme === 'dark') android()?.setTheme?.(resolvedTheme);
  }, [resolvedTheme]);
  return null;
}
