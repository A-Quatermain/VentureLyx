'use client';

import { useState, type FormEvent } from 'react';
import { apiFetch, ApiError } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { Button } from '@/components/ui/Button';

const inputCls =
  'min-h-[42px] rounded-lg border border-border bg-background px-3 text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20';

export interface ScanSummary {
  healthScore: number | null;
  status: 'pending' | 'ready';
}

// The shared results view for a scan, whether reached right after
// submitting (growth-scan/page.tsx pushes straight here with the fresh
// scanId) or later from the emailed report link
// (growthScanReportEmail's ${APP_BASE_URL}/growth-scan/${id}) — one
// implementation instead of two copies of the same polling/unlock logic.
export function GrowthScanResult({ scanId, initial }: { scanId: string; initial: ScanSummary }) {
  // fallbackData from the server-rendered fetch means no "Scanning…" flash
  // on first paint when the crawl is already done. Keeps polling every 5s
  // while still pending, same as before.
  const { data } = useApi<ScanSummary>(`/growth-scan/${scanId}/summary`, {
    fallbackData: initial,
    refreshInterval: (d) => (d?.status === 'ready' ? 0 : 5000),
  });
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'submitting' | 'done' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function unlock(e: FormEvent) {
    e.preventDefault();
    setStatus('submitting');
    setError(null);
    try {
      await apiFetch(`/growth-scan/${scanId}/unlock`, { method: 'POST', body: JSON.stringify({ email }) });
      setStatus('done');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
      setStatus('error');
    }
  }

  return (
    <div className="mt-6">
      {!data || data.status === 'pending' ? (
        <p className="text-sm text-muted-foreground">Scanning your site — this takes about a minute…</p>
      ) : (
        <div className="rounded-lg border border-border p-5 text-center">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Health score</p>
          <p className="mt-1 font-display text-4xl font-bold tabular-nums">{data.healthScore}/100</p>
        </div>
      )}

      {status === 'done' ? (
        <p className="mt-4 text-sm font-medium text-success">Check your inbox — your full report is on its way.</p>
      ) : (
        <form onSubmit={unlock} className="mt-4 flex flex-col gap-2">
          <label className="text-sm text-muted-foreground">
            Get the full report (issues, opportunities, next steps) by email
          </label>
          <div className="flex gap-2">
            <input
              type="email" required placeholder="you@business.com"
              value={email} onChange={(e) => setEmail(e.target.value)}
              className={`${inputCls} flex-1`}
            />
            <Button type="submit" disabled={status === 'submitting'}>
              {status === 'submitting' ? 'Sending…' : 'Get my report'}
            </Button>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </form>
      )}
    </div>
  );
}
