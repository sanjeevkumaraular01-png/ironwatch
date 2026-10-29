/** The IronWatch Android app, when the page runs inside it (window.IronWatchAndroid is the app's bridge). */
export interface AndroidBridge {
  appVersion?: () => string;
  hasPush?: () => boolean;
  pushToken?: () => string;
  /** Status and navigation bar colours follow the page's theme */
  setTheme?: (theme: 'light' | 'dark') => void;
  /** The screen stays on (console pages) */
  keepAwake?: (on: boolean) => void;
  /** Fingerprint / face / PIN before the app opens */
  canAppLock?: () => boolean;
  appLockEnabled?: () => boolean;
  setAppLock?: (on: boolean) => void;
}

export const inAndroidApp = () => typeof navigator !== 'undefined' && /IronWatchAndroid\//.test(navigator.userAgent);

export const android = (): AndroidBridge | null =>
  typeof window !== 'undefined' ? ((window as unknown as { IronWatchAndroid?: AndroidBridge }).IronWatchAndroid ?? null) : null;
