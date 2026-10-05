'use client';

import { useEffect, useMemo, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload, X, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { api, apiPost } from '@/lib/api';

interface PreviewRow {
  row: number;
  status: 'ok' | 'duplicate' | 'error';
  messages: string[];
  data?: { hostname: string; ipAddress?: string; ipmiAddress?: string; type: string; vendor?: string; datacenter?: string; agentName?: string; agentId?: string | null };
}
interface Preview {
  rows: PreviewRow[];
  summary: { total: number; ok: number; duplicates: number; errors: number };
}
interface CommitResult {
  created: number;
  results: Array<{ row: number; status: 'created' | 'skipped' | 'failed'; message?: string }>;
}

const errorText = (err: unknown) =>
  err instanceof AxiosError ? ((err.response?.data as { message?: string | string[] })?.message ?? err.message).toString() : String(err);

const inputCls = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';

async function downloadTemplate() {
  try {
    const res = await api.get('/asset-import/template', { responseType: 'blob' });
    const url = URL.createObjectURL(res.data as Blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ironwatch-servers-template.xlsx';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (err) {
    toast.error(`Could not download the template: ${errorText(err)}`);
  }
}

export function ImportAssetsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [checking, setChecking] = useState(false);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<CommitResult | null>(null);
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [withLogin, setWithLogin] = useState(false);
  const [cred, setCred] = useState({ type: 'REDFISH', username: '', password: '', port: '443' });

  useEffect(() => {
    if (!open) {
      setFile(null);
      setPreview(null);
      setResult(null);
      setProblemsOnly(false);
      setWithLogin(false);
      setCred({ type: 'REDFISH', username: '', password: '', port: '443' });
    }
  }, [open]);

  const check = async (f: File) => {
    setFile(f);
    setPreview(null);
    setResult(null);
    setChecking(true);
    try {
      const form = new FormData();
      form.append('file', f);
      setPreview(await apiPost<Preview>('/asset-import/preview', form));
    } catch (err) {
      toast.error(errorText(err));
      setFile(null);
    } finally {
      setChecking(false);
    }
  };

  const runImport = async () => {
    if (!file || !preview) return;
    if (withLogin && (!cred.username.trim() || !cred.password)) return toast.error('Enter the username and password, or switch off "same login"');
    setImporting(true);
    try {
      const form = new FormData();
      form.append('file', file);
      if (withLogin) {
        form.append('credentialType', cred.type);
        form.append('credentialUsername', cred.username.trim());
        form.append('credentialPassword', cred.password);
        form.append('credentialPort', cred.port || '443');
      }
      const r = await apiPost<CommitResult>('/asset-import/commit', form);
      setResult(r);
      setCred((c) => ({ ...c, password: '' }));
      qc.invalidateQueries({ queryKey: ['assets'] });
      qc.invalidateQueries({ queryKey: ['asset-stats'] });
      toast.success(`${r.created} server${r.created === 1 ? '' : 's'} imported`);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setImporting(false);
    }
  };

  const rows = useMemo(() => (preview?.rows ?? []).filter((r) => !problemsOnly || r.status !== 'ok'), [preview, problemsOnly]);
  const failed = result?.results.filter((r) => r.status === 'failed') ?? [];

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-background/60 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 flex max-h-[92vh] w-[calc(100%-2rem)] max-w-5xl -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border border-border bg-card shadow-xl">
          <div className="flex items-start justify-between gap-4 border-b border-border p-5">
            <div>
              <Dialog.Title className="text-lg font-semibold text-foreground">Import servers from Excel</Dialog.Title>
              <Dialog.Description className="text-xs text-muted-foreground">
                Fill in the template (one server per row, IP or BMC address is enough), upload it, check the preview, import. You can correct details later.
              </Dialog.Description>
            </div>
            <Dialog.Close className="rounded-md p-1 text-muted-foreground hover:bg-accent" aria-label="Close">
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={downloadTemplate} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:bg-accent">
                <Download className="h-4 w-4" /> Download template (.xlsx)
              </button>
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:opacity-90">
                {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                {file ? 'Choose another file' : 'Choose file (.xlsx or .csv)'}
                <input
                  id="import-file"
                  type="file"
                  accept=".xlsx,.csv"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) void check(f);
                  }}
                />
              </label>
              {file && (
                <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                  <FileSpreadsheet className="h-4 w-4" /> {file.name}
                </span>
              )}
            </div>

            {preview && !result && (
              <>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="rounded-full bg-emerald-500/10 px-2.5 py-1 font-medium text-emerald-600 dark:text-emerald-400">{preview.summary.ok} ready</span>
                  {preview.summary.duplicates > 0 && (
                    <span className="rounded-full bg-amber-500/10 px-2.5 py-1 font-medium text-amber-600 dark:text-amber-400">{preview.summary.duplicates} already exist (skipped)</span>
                  )}
                  {preview.summary.errors > 0 && (
                    <span className="rounded-full bg-red-500/10 px-2.5 py-1 font-medium text-red-600 dark:text-red-400">{preview.summary.errors} with errors (skipped)</span>
                  )}
                  <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
                    <input id="import-problems-only" type="checkbox" checked={problemsOnly} onChange={(e) => setProblemsOnly(e.target.checked)} /> Show problems only
                  </label>
                </div>

                <div className="max-h-[42vh] overflow-auto rounded-lg border border-border">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-muted">
                      <tr className="text-left text-xs text-muted-foreground">
                        <th className="px-3 py-2 font-medium">Row</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                        <th className="px-3 py-2 font-medium">Hostname</th>
                        <th className="px-3 py-2 font-medium">IP</th>
                        <th className="px-3 py-2 font-medium">BMC</th>
                        <th className="px-3 py-2 font-medium">Type</th>
                        <th className="px-3 py-2 font-medium">Reached via</th>
                        <th className="px-3 py-2 font-medium">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {rows.map((r) => (
                        <tr key={r.row} className={r.status === 'error' ? 'bg-red-500/5' : r.status === 'duplicate' ? 'bg-amber-500/5' : ''}>
                          <td className="px-3 py-1.5 tabular-nums text-muted-foreground">{r.row}</td>
                          <td className="px-3 py-1.5">
                            {r.status === 'ok' ? (
                              <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-label="ready" />
                            ) : r.status === 'duplicate' ? (
                              <AlertTriangle className="h-4 w-4 text-amber-500" aria-label="already exists" />
                            ) : (
                              <XCircle className="h-4 w-4 text-red-500" aria-label="error" />
                            )}
                          </td>
                          <td className="px-3 py-1.5 text-foreground">{r.data?.hostname ?? '—'}</td>
                          <td className="px-3 py-1.5 font-mono text-xs">{r.data?.ipAddress ?? ''}</td>
                          <td className="px-3 py-1.5 font-mono text-xs">{r.data?.ipmiAddress ?? ''}</td>
                          <td className="px-3 py-1.5 text-xs">{r.data?.type ?? ''}</td>
                          <td className="px-3 py-1.5 text-xs">{r.data ? (r.data.agentName ?? 'direct') : ''}</td>
                          <td className="px-3 py-1.5 text-xs text-muted-foreground">{r.messages.join('; ')}</td>
                        </tr>
                      ))}
                      {rows.length === 0 && (
                        <tr>
                          <td colSpan={8} className="px-3 py-6 text-center text-sm text-muted-foreground">No problems found.</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="rounded-lg border border-border p-3">
                  <label className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <input id="import-with-login" type="checkbox" checked={withLogin} onChange={(e) => setWithLogin(e.target.checked)} />
                    Add the same BMC login to every imported server
                  </label>
                  <p className="mt-1 text-xs text-muted-foreground">Useful when all iLOs / iDRACs share one monitoring account. Stored encrypted; you can change it per server later.</p>
                  {withLogin && (
                    <div className="mt-3 grid gap-3 sm:grid-cols-4">
                      <select id="import-cred-type" value={cred.type} onChange={(e) => setCred({ ...cred, type: e.target.value, port: e.target.value === 'IPMI' ? '623' : '443' })} className={inputCls}>
                        <option value="REDFISH">Redfish (recommended)</option>
                        <option value="IPMI">IPMI</option>
                      </select>
                      <input id="import-cred-user" value={cred.username} onChange={(e) => setCred({ ...cred, username: e.target.value })} placeholder="Username" autoComplete="off" className={inputCls} />
                      <input id="import-cred-pass" type="password" value={cred.password} onChange={(e) => setCred({ ...cred, password: e.target.value })} placeholder="Password" autoComplete="new-password" className={inputCls} />
                      <input id="import-cred-port" value={cred.port} onChange={(e) => setCred({ ...cred, port: e.target.value.replace(/\D/g, '') })} placeholder="Port" className={inputCls} />
                    </div>
                  )}
                </div>
              </>
            )}

            {result && (
              <div className="space-y-3">
                <div className="flex items-center gap-2 rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" />
                  {result.created} server{result.created === 1 ? '' : 's'} imported. {result.results.filter((r) => r.status === 'skipped').length} skipped.
                  {failed.length > 0 && ` ${failed.length} failed.`}
                </div>
                {failed.length > 0 && (
                  <ul className="list-disc space-y-1 pl-5 text-xs text-red-600 dark:text-red-400">
                    {failed.map((f) => (
                      <li key={f.row}>
                        Row {f.row}: {f.message}
                      </li>
                    ))}
                  </ul>
                )}
                <p className="text-xs text-muted-foreground">Monitoring reads each server within a few minutes. Open any server to correct its details.</p>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 border-t border-border p-4">
            <Dialog.Close className="rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-accent">{result ? 'Done' : 'Cancel'}</Dialog.Close>
            {preview && !result && (
              <button
                type="button"
                onClick={runImport}
                disabled={importing || preview.summary.ok === 0}
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                {importing && <Loader2 className="h-4 w-4 animate-spin" />}
                Import {preview.summary.ok} server{preview.summary.ok === 1 ? '' : 's'}
              </button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
