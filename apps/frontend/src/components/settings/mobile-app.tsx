'use client';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import { AlertTriangle, BellOff, BellRing, CheckCircle2, Download, Loader2, Lock, Share, Smartphone, Trash2 } from 'lucide-react';
import { android, inAndroidApp } from '@/lib/android';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api';
import { appSupported, currentSubscription, disablePush, enablePush, isIos, pushSupported, useInstallPrompt } from '@/lib/pwa';

interface Device {
  id: string;
  endpoint: string;
  deviceName: string | null;
  minSeverity: string;
  createdAt: string;
  lastSentAt: string | null;
}

export const SEVERITY_CHOICES = [
  { value: 'CRITICAL', label: 'Critical only' },
  { value: 'WARNING', label: 'Warnings and critical' },
  { value: 'INFO', label: 'Everything' },
];

/** Install IronWatch as an app and get alerts as notifications on this phone or computer. */
export function MobileAppSettings() {
  const qc = useQueryClient();
  const { canInstall, installed, install } = useInstallPrompt();
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [severity, setSeverity] = useState('WARNING');
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('default');
  const secure = typeof window !== 'undefined' && window.isSecureContext;
  const ios = typeof navigator !== 'undefined' && isIos();

  useEffect(() => {
    setPermission(pushSupported() ? Notification.permission : 'unsupported');
    currentSubscription()
      .then((s) => setEndpoint(s?.endpoint ?? null))
      .catch(() => undefined)
      .finally(() => setChecked(true));
  }, []);

  const { data: devices } = useQuery({ queryKey: ['push-devices'], queryFn: () => apiGet<Device[]>('/push/devices') });
  const thisDevice = devices?.find((d) => d.endpoint === endpoint);
  useEffect(() => {
    if (thisDevice) setSeverity(thisDevice.minSeverity);
  }, [thisDevice]);

  const enable = useMutation({
    mutationFn: () => enablePush(severity),
    onSuccess: async () => {
      setPermission(Notification.permission);
      setEndpoint((await currentSubscription())?.endpoint ?? null);
      qc.invalidateQueries({ queryKey: ['push-devices'] });
      toast.success('Notifications are on for this device');
    },
    onError: (e: Error) => {
      setPermission(pushSupported() ? Notification.permission : 'unsupported');
      toast.error(e.message);
    },
  });
  const disable = useMutation({
    mutationFn: async () => {
      if (thisDevice) await apiDelete(`/push/devices/${thisDevice.id}`);
      await disablePush();
    },
    onSuccess: () => {
      setEndpoint(null);
      qc.invalidateQueries({ queryKey: ['push-devices'] });
      toast.success('Notifications are off for this device');
    },
  });
  const changeSeverity = useMutation({
    mutationFn: ({ id, minSeverity }: { id: string; minSeverity: string }) => apiPatch(`/push/devices/${id}`, { minSeverity }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['push-devices'] }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiDelete(`/push/devices/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['push-devices'] });
      toast.success('Device removed');
    },
  });
  const test = useMutation({
    mutationFn: () => apiPost<{ devices: number; sent: number }>('/push/test'),
    onSuccess: (r) => (r.sent ? toast.success(`Test sent to ${r.sent} device${r.sent === 1 ? '' : 's'}`) : toast.error('No device could be reached. Turn notifications on again on that device.')),
  });

  const on = !!endpoint && !!thisDevice && permission === 'granted';

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <AndroidAppCard />
      <AppLockCard />
      {/* Install */}
      <section className="rounded-xl border border-border bg-card p-5">
        <div className="flex items-start gap-3">
          <Smartphone className="mt-0.5 h-5 w-5 text-primary" />
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold text-foreground">IronWatch app</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Install IronWatch on your phone or computer: it opens full screen from the home screen, with the dashboard, alerts, servers, power and console.
            </p>
          </div>
        </div>

        <div className="mt-4">
          {installed ? (
            <p className="flex items-center gap-2 text-sm font-medium text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" /> You are using the installed app
            </p>
          ) : canInstall ? (
            <button
              onClick={async () => (await install()) && toast.success('IronWatch installed')}
              className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
            >
              <Download className="h-4 w-4" /> Install app
            </button>
          ) : ios ? (
            <ol className="list-decimal space-y-1 pl-5 text-sm text-foreground">
              <li>
                Open this page in <b>Safari</b>.
              </li>
              <li>
                Tap <Share className="inline h-3.5 w-3.5 align-[-2px]" /> <b>Share</b>, then <b>Add to Home Screen</b>.
              </li>
              <li>Open IronWatch from the home screen and turn on notifications below.</li>
            </ol>
          ) : (
            <p className="text-sm text-muted-foreground">
              Android (Chrome): menu ⋮ → <b>Install app</b> or <b>Add to Home screen</b>. Computer (Chrome / Edge): the install icon at the right of the address bar.
            </p>
          )}
        </div>

        {!secure && (
          <p className="mt-4 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            The app and notifications need IronWatch on a domain with a valid HTTPS certificate. Browsers turn them off on an address with a certificate warning.
          </p>
        )}
      </section>

      {/* Notifications on this device */}
      <section className="rounded-xl border border-border bg-card p-5">
        <div className="flex items-start gap-3">
          {on ? <BellRing className="mt-0.5 h-5 w-5 text-primary" /> : <BellOff className="mt-0.5 h-5 w-5 text-muted-foreground" />}
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold text-foreground">Alerts on this device</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Alerts for the servers you can see arrive as notifications, even when IronWatch is closed. Critical alerts stay on screen until you open them.
            </p>
          </div>
        </div>

        {!checked ? (
          <Loader2 className="mt-4 h-4 w-4 animate-spin text-muted-foreground" />
        ) : !appSupported() || permission === 'unsupported' ? (
          <p className="mt-4 text-sm text-muted-foreground">
            {ios && !installed ? 'On iPhone, add IronWatch to the home screen first (left), then open it from there.' : 'This browser cannot receive notifications from IronWatch here.'}
          </p>
        ) : (
          <div className="mt-4 space-y-3">
            <label className="block text-sm">
              <span className="text-muted-foreground">Send me</span>
              <select
                id="push-severity"
                value={severity}
                onChange={(e) => {
                  setSeverity(e.target.value);
                  if (thisDevice) changeSeverity.mutate({ id: thisDevice.id, minSeverity: e.target.value });
                }}
                className="mt-1 block w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground"
              >
                {SEVERITY_CHOICES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            {permission === 'denied' && (
              <p className="text-xs text-red-600 dark:text-red-400">Notifications are blocked for this site. Allow them in the browser&apos;s site settings, then come back.</p>
            )}
            <div className="flex flex-wrap gap-2">
              {on ? (
                <>
                  <button onClick={() => test.mutate()} disabled={test.isPending} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
                    {test.isPending ? 'Sending…' : 'Send a test'}
                  </button>
                  <button onClick={() => disable.mutate()} disabled={disable.isPending} className="rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-accent disabled:opacity-50">
                    Turn off here
                  </button>
                </>
              ) : (
                <button
                  onClick={() => enable.mutate()}
                  disabled={enable.isPending || permission === 'denied'}
                  className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
                >
                  {enable.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <BellRing className="h-4 w-4" />} Turn on notifications
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* All my devices */}
      {!!devices?.length && (
        <section className="rounded-xl border border-border bg-card p-5 lg:col-span-2">
          <h2 className="font-semibold text-foreground">My devices</h2>
          <ul className="mt-3 divide-y divide-border">
            {devices.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                <Smartphone className="h-4 w-4 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-foreground">
                    {d.deviceName ?? 'Device'}
                    {d.endpoint === endpoint && <span className="ml-2 rounded-md bg-primary/15 px-1.5 py-0.5 text-[11px] text-primary">this device</span>}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {SEVERITY_CHOICES.find((s) => s.value === d.minSeverity)?.label} · added {formatDistanceToNow(new Date(d.createdAt), { addSuffix: true })}
                    {d.lastSentAt && ` · last alert ${formatDistanceToNow(new Date(d.lastSentAt), { addSuffix: true })}`}
                  </div>
                </div>
                <button onClick={() => remove.mutate(d.id)} aria-label="Remove device" className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-red-500">
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';
/** Where the backend serves /uploads (same origin behind nginx). */
const uploadsBase = () => (/^https?:\/\//.test(API_URL) ? API_URL.replace(/\/api\/v1\/?$/, '') : '');

interface AndroidBuild {
  versionName: string;
  size: number;
  push: boolean;
  builtAt: string;
}

/** The Android app (APK): download link, or the installed version when this page runs inside the app. */
/** Fingerprint, face or PIN before the app opens (the Android app only). */
function AppLockCard() {
  const [on, setOn] = useState(false);
  const [can, setCan] = useState(true);
  useEffect(() => {
    try {
      const b = android();
      setOn(!!b?.appLockEnabled?.());
      setCan(b?.canAppLock ? b.canAppLock() : true);
    } catch {
      /* an older app without this */
    }
  }, []);
  if (!inAndroidApp() || !android()?.setAppLock) return null;
  const toggle = () => {
    const next = !on;
    android()?.setAppLock?.(next);
    setOn(next);
    toast.success(next ? 'App lock is on' : 'App lock is off');
  };
  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <div className="flex items-start gap-3">
        <Lock className="mt-0.5 h-5 w-5 text-primary" />
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold text-foreground">App lock</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Ask for your fingerprint, face or phone PIN when IronWatch opens after a few minutes away. You stay signed in; the lock only protects the open app.
          </p>
          {can ? (
            <button
              onClick={toggle}
              role="switch"
              aria-checked={on}
              className={`mt-3 flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium ${on ? 'bg-primary text-primary-foreground' : 'border border-border text-foreground'}`}
            >
              <Lock className="h-4 w-4" /> {on ? 'App lock is on' : 'Turn app lock on'}
            </button>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">Set a screen lock (PIN, fingerprint or face) on this phone first.</p>
          )}
        </div>
      </div>
    </section>
  );
}

function AndroidAppCard() {
  const inApp = typeof navigator !== 'undefined' && /IronWatchAndroid\//.test(navigator.userAgent);
  const appVersion = inApp ? navigator.userAgent.match(/IronWatchAndroid\/([\w.]+)/)?.[1] : null;
  const { data } = useQuery({
    queryKey: ['android-build'],
    queryFn: async () => {
      const r = await fetch(`${uploadsBase()}/uploads/mobile/android.json`, { cache: 'no-store' });
      return r.ok ? ((await r.json()) as AndroidBuild) : null;
    },
    retry: false,
  });
  return (
    <section className="rounded-xl border border-border bg-card p-5 lg:col-span-2">
      <div className="flex flex-wrap items-start gap-4">
        <Smartphone className="mt-0.5 h-5 w-5 text-primary" />
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold text-foreground">Android app</h2>
          {inApp ? (
            <p className="mt-1 text-sm text-muted-foreground">
              You are using the IronWatch Android app{appVersion ? ` ${appVersion}` : ''}.
              {data && appVersion && data.versionName !== appVersion && <> A newer version ({data.versionName}) is available below.</>}
            </p>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">
              The IronWatch app for Android phones: opens straight into IronWatch, saves reports to Downloads{data?.push ? ', and shows alerts as notifications with an alarm sound for critical ones' : ''}.
            </p>
          )}
          {data ? (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <a
                href={`${uploadsBase()}/uploads/mobile/ironwatch.apk`}
                download="IronWatch.apk"
                className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
              >
                <Download className="h-4 w-4" /> Download Android app ({data.versionName}, {Math.round(data.size / 1024 / 1024 * 10) / 10} MB)
              </a>
              <span className="text-xs text-muted-foreground">Built {formatDistanceToNow(new Date(data.builtAt), { addSuffix: true })}</span>
            </div>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">No Android build published yet.</p>
          )}
          {!inApp && data && (
            <p className="mt-3 text-xs text-muted-foreground">
              On the phone: open this page, tap Download, open the file and allow &quot;Install unknown apps&quot; for the browser when Android asks. Updates install the same way over the old version.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
