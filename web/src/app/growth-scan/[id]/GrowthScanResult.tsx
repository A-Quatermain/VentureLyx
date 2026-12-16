'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { apiFetch, ApiError } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { Button } from '@/components/ui/Button';
import { metaEventId, trackMetaEvent } from '@/components/MetaPixel';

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
export function GrowthScanResult({ scanId, initial, fromAd }: { scanId: string; initial: ScanSummary; fromAd?: boolean }) {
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

  const [setupStatus, setSetupStatus] = useState<'idle' | 'submitting' | 'done' | 'error'>('idle');
  const [setupError, setSetupError] = useState<string | null>(null);
  const [showSetupForm, setShowSetupForm] = useState(false);

  async function unlock(e: FormEvent) {
    e.preventDefault();
    setStatus('submitting');
    setError(null);
    try {
      const eventId = metaEventId();
      await apiFetch(`/growth-scan/${scanId}/unlock`, { method: 'POST', body: JSON.stringify({ email, eventId }) });
      trackMetaEvent('Lead', eventId);
      setStatus('done');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
      setStatus('error');
    }
  }

  async function requestSetup(e: FormEvent) {
    e.preventDefault();
    const form = new FormData(e.target as HTMLFormElement);
    setSetupStatus('submitting');
    setSetupError(null);
    try {
      await apiFetch(`/growth-scan/${scanId}/request-setup`, {
        method: 'POST',
        body: JSON.stringify({
          email, name: form.get('name'), phone: form.get('phone') || undefined, notes: form.get('notes') || undefined,
        }),
      });
      setSetupStatus('done');
    } catch (err) {
      setSetupError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
      setSetupStatus('error');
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
        <>
          <p className="mt-4 text-sm font-medium text-success">Check your inbox — your full report is on its way.</p>
          {fromAd && (
            <div className="mt-6 border-t border-border pt-5">
              <p className="text-sm font-medium">Ready to fix what&rsquo;s costing you leads?</p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <Link
                  href="/get-started"
                  className="inline-flex min-h-[42px] items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground shadow-sm transition hover:bg-primary-hover hover:shadow-md"
                >
                  Start 7-day trial
                </Link>
                <Button variant="ghost" onClick={() => setShowSetupForm(true)} disabled={showSetupForm || setupStatus === 'done'}>
                  Have us set it up
                </Button>
              </div>

              {setupStatus === 'done' ? (
                <p className="mt-3 text-sm font-medium text-success">
                  Got it — we&rsquo;ll reach out shortly to get you set up.
                </p>
              ) : showSetupForm && (
                <form onSubmit={requestSetup} className="mt-3 flex flex-col gap-2 rounded-lg border border-border p-3">
                  <input name="name" required placeholder="Your name" className={inputCls} />
                  <input name="phone" placeholder="Phone (optional)" className={inputCls} />
                  <textarea name="notes" placeholder="Anything we should know? (optional)" rows={2}
                    className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20" />
                  {setupError && <p className="text-sm text-destructive">{setupError}</p>}
                  <Button type="submit" disabled={setupStatus === 'submitting'}>
                    {setupStatus === 'submitting' ? 'Sending…' : 'Request setup'}
                  </Button>
                </form>
              )}
            </div>
          )}
        </>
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
