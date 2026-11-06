'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Download, FileDown, Loader2, Lock } from 'lucide-react';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';

interface Info {
  fileName: string;
  expiresAt: string;
  needsPassword: boolean;
  downloads: number;
}

/** A shared file from S3 Workspace, opened without an IronWatch account. */
export default function SharePage() {
  const { token } = useParams<{ token: string }>();
  const [info, setInfo] = useState<Info | null>(null);
  const [gone, setGone] = useState(false);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch(`${API_URL}/public/s3/share/${token}`)
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const body = (await r.json()) as { data?: Info } & Info;
        setInfo(body.data ?? body);
      })
      .catch(() => setGone(true));
  }, [token]);

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch(`${API_URL}/public/s3/share/${token}/download`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: password || null }) });
      if (r.status === 403) throw new Error('Wrong password');
      if (!r.ok) throw new Error('This link does not exist or has expired');
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = info?.fileName ?? 'file';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Download failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-10 text-foreground">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Webyne IronWatch · shared file</p>
        {gone ? (
          <p className="mt-4 text-sm">This link does not exist any more, or it has expired. Ask the person who sent it for a new one.</p>
        ) : !info ? (
          <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
        ) : (
          <>
            <h1 className="mt-3 flex items-center gap-2 break-all text-lg font-semibold"><FileDown className="h-5 w-5 shrink-0 text-primary" /> {info.fileName}</h1>
            <p className="mt-1 text-xs text-muted-foreground">Available until {new Date(info.expiresAt).toLocaleString()}</p>
            {info.needsPassword && (
              <label className="mt-4 block text-sm">
                <span className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground"><Lock className="h-3.5 w-3.5" /> This link needs a password</span>
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none" autoFocus />
              </label>
            )}
            {error && <p className="mt-3 text-sm text-red-500">{error}</p>}
            <button onClick={download} disabled={busy || (info.needsPassword && !password)} className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground disabled:opacity-50">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download
            </button>
          </>
        )}
      </div>
    </main>
  );
}
