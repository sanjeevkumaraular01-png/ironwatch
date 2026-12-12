'use client';

import { useEffect, useState } from 'react';
import { apiGet, apiPost } from '@/lib/api';

/** The installable app (PWA): service worker, "Install app" prompt and push notifications on this device. */

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

export const isStandalone = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true);

export const isIos = () => typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent);

/** Service workers and push need HTTPS with a certificate the phone trusts (or localhost). */
export const appSupported = () => typeof window !== 'undefined' && window.isSecureContext && 'serviceWorker' in navigator;

export const pushSupported = () => appSupported() && 'PushManager' in window && 'Notification' in window;

/** Called once from the root providers. */
export function bootPwa() {
  if (typeof window === 'undefined') return;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e as InstallPromptEvent;
    changed();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    changed();
  });
  if (!appSupported()) return;
  navigator.serviceWorker
    .register('/sw.js', { scope: '/' })
    .then(() => resyncPush())
    .catch(() => undefined);
}

export function useInstallPrompt() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return {
    canInstall: !!deferredPrompt,
    installed: isStandalone(),
    install: async () => {
      if (!deferredPrompt) return false;
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      deferredPrompt = null;
      changed();
      return outcome === 'accepted';
    },
  };
}

function keyBytes(base64url: string) {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export function deviceName() {
  const ua = navigator.userAgent;
  const os = /android/i.test(ua) ? 'Android' : /iphone|ipad|ipod/i.test(ua) ? 'iPhone' : /windows/i.test(ua) ? 'Windows' : /mac os/i.test(ua) ? 'Mac' : /linux/i.test(ua) ? 'Linux' : 'Device';
  const browser = /edg\//i.test(ua) ? 'Edge' : /chrome|crios/i.test(ua) ? 'Chrome' : /firefox|fxios/i.test(ua) ? 'Firefox' : /safari/i.test(ua) ? 'Safari' : 'Browser';
  return `${os} · ${browser}${isStandalone() ? ' (app)' : ''}`;
}

export async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

const toDto = (sub: PushSubscription, minSeverity?: string) => {
  const json = sub.toJSON() as { endpoint: string; keys?: { p256dh?: string; auth?: string } };
  return { endpoint: json.endpoint, p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '', deviceName: deviceName(), ...(minSeverity && { minSeverity }) };
};

/** Asks permission (if needed), subscribes this device and registers it with IronWatch. */
export async function enablePush(minSeverity: string) {
  if (!pushSupported()) throw new Error('This browser cannot receive notifications here');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notifications are blocked for IronWatch in this browser. Allow them in the site settings and try again.');
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await apiGet<{ publicKey: string }>('/push/public-key');
  let sub = await reg.pushManager.getSubscription();
  // A subscription made with another key (e.g. a different IronWatch) cannot be reused
  const current = sub?.options.applicationServerKey;
  if (sub && current && btoa(String.fromCharCode(...new Uint8Array(current))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== publicKey) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  return apiPost<{ id: string }>('/push/devices', toDto(sub, minSeverity));
}

export async function disablePush() {
  const sub = await currentSubscription();
  await sub?.unsubscribe();
}

/** On each app start: tells IronWatch this device is still subscribed (and to whom it now belongs). */
async function resyncPush() {
  try {
    if (!pushSupported() || Notification.permission !== 'granted' || !JSON.parse(localStorage.getItem('nexusbmc-auth') ?? '{}')?.state?.isAuthenticated) return;
    if (sessionStorage.getItem('iw-push-synced')) return;
    const sub = await currentSubscription();
    if (!sub) return;
    await apiPost('/push/devices', toDto(sub));
    sessionStorage.setItem('iw-push-synced', '1');
  } catch {
    // Signed out or offline: the next start tries again
  }
}
