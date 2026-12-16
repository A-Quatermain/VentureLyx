'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch, ApiError } from '@/lib/api';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { MetaPixel } from '@/components/MetaPixel';

const inputCls =
  'min-h-[42px] rounded-lg border border-border bg-background px-3 text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20';

// Submits the URL, then navigates straight to /growth-scan/[id] — the same
// URL the emailed report link (growthScanReportEmail) points back to, so
// there's exactly one implementation of the results view (GrowthScanResult)
// instead of this page holding a second copy of it in local state.
export default function GrowthScanPage() {
  const router = useRouter();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const { scanId } = await apiFetch<{ scanId: string }>('/growth-scan', {
        method: 'POST', body: JSON.stringify({ url }),
      });
      router.push(`/growth-scan/${scanId}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <MetaPixel />
      <Card className="w-full max-w-md p-8">
        <p className="font-display text-lg font-bold tracking-tight">Free Growth Scan</p>
        <p className="mt-1 text-sm text-muted-foreground">
          See your site&rsquo;s health score and growth opportunities in under a minute. No obligation.
        </p>

        <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm text-muted-foreground">
            Your website
            <input
              type="url" required placeholder="https://yourbusiness.com"
              value={url} onChange={(e) => setUrl(e.target.value)}
              className={inputCls}
            />
          </label>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" disabled={busy} className="mt-2">
            {busy ? 'Starting scan…' : 'Scan my site'}
          </Button>
        </form>
      </Card>
    </main>
  );
}
