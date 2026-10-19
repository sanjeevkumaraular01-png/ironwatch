'use client';

import { useState } from 'react';
import { ExternalLink, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { AxiosError } from 'axios';
import { apiPost } from '@/lib/api';
import { useFeatures } from '@/hooks/use-features';

/**
 * Opens the BMC's own web interface (iLO, iDRAC, XClarity, OpenBMC) through IronWatch, so it
 * works for private BMC addresses too: IronWatch creates a short console session and the new
 * tab follows a one-time link to the console port; traffic goes through the server's DC agent.
 */
export async function openBmcConsole(assetId: string) {
  // Open the tab synchronously in the click handler, or popup blockers stop it
  const tab = window.open('about:blank', '_blank');
  if (tab) {
    tab.document.title = 'Opening BMC console…';
    tab.document.body.style.cssText = 'font-family:system-ui,sans-serif;background:#0b1220;color:#94a3b8;display:grid;place-items:center;height:100vh;margin:0';
    tab.document.body.textContent = 'Connecting to the BMC through IronWatch…';
  }
  try {
    const { url } = await apiPost<{ url: string }>(`/bmc-console/assets/${assetId}/session`);
    if (tab) {
      tab.opener = null;
      tab.location.href = url;
    } else {
      window.location.href = url;
    }
  } catch (err) {
    tab?.close();
    const message = err instanceof AxiosError ? (err.response?.data as { message?: string })?.message ?? err.message : String(err);
    toast.error(`Could not open the BMC console: ${message}`);
  }
}

export function OpenBmcConsoleButton({ assetId, className, label = 'Open BMC web console' }: { assetId: string; className?: string; label?: string }) {
  const [busy, setBusy] = useState(false);
  const { isEnabled } = useFeatures();
  // Off by default (Settings → Features → BMC web console): clients get KVM only
  if (!isEnabled('bmcWebConsole')) return null;
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await openBmcConsole(assetId);
        } finally {
          setBusy(false);
        }
      }}
      className={className}
      title="Opens the iLO / iDRAC web interface through IronWatch (works for private BMC addresses)"
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />} {label}
    </button>
  );
}
