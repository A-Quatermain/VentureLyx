'use client';

/**
 * Venturelyx :: dedicated ad landing page (Part 3 — Venturelyx's own
 * funnel). Deliberately not the homepage and not the plain /growth-scan
 * form: a paid-traffic landing page gets one job — convert the click —
 * so there's no nav, no pricing section, no module tour here. Submits to
 * the same POST /growth-scan the generic form uses, then hands off to
 * the shared results view (GrowthScanResult) with ?src=ad so it shows
 * the two funnel CTAs (Part 3) instead of just the plain "check your
 * inbox" the generic flow gets.
 */
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle, MagnifyingGlass } from '@phosphor-icons/react';
import { apiFetch, ApiError } from '@/lib/api';
import { VideoHero } from '@/components/VideoHero';
import { Button } from '@/components/ui/Button';
import { MetaPixel } from '@/components/MetaPixel';

// Same verified N&P Pools numbers the homepage's case study section uses
// (queried 2026-09-22 against the running database) — never restated as
// anything other than what they are: search-visible page count and
// ScaleSEO health score, before/after.
const PROOF = { before: 1, after: 15, healthBefore: 74, healthAfter: 90 };

export default function FreeGrowthScanAdPage() {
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
      router.push(`/growth-scan/${scanId}?src=ad`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-background">
      <MetaPixel />

      <section className="relative isolate overflow-hidden">
        <VideoHero
          poster="/video/hero-trades-poster.jpg"
          mp4="/video/hero-trades.mp4"
          webm="/video/hero-trades.webm"
          className="absolute inset-0 -z-10"
        />
        <div className="absolute inset-0 -z-10 bg-gradient-to-b from-black/75 via-black/60 to-background" />

        <div className="mx-auto flex min-h-screen max-w-5xl flex-col items-center justify-center px-6 py-20 text-center">
          <img src="/brand/logo-full-white.png" alt="Venturelyx" className="mb-8 h-10 w-auto sm:h-14" />
          <p className="font-display text-xs font-semibold uppercase tracking-widest text-white/70">
            Free Growth Scan
          </p>
          <h1 className="mt-3 max-w-2xl font-display text-4xl font-bold leading-tight tracking-tight text-white sm:text-5xl">
            See what&rsquo;s costing you leads
          </h1>
          <p className="mt-5 max-w-xl text-base leading-relaxed text-white/85 sm:text-lg">
            In under a minute, we&rsquo;ll scan your website and show you exactly what&rsquo;s turning
            searchers away before they ever call — no obligation, nothing installed.
          </p>

          <form onSubmit={onSubmit} className="mt-8 flex w-full max-w-md flex-col gap-2 sm:flex-row">
            <input
              type="url" required placeholder="https://yourbusiness.com"
              value={url} onChange={(e) => setUrl(e.target.value)}
              className="min-h-[48px] flex-1 rounded-lg border border-white/20 bg-white/10 px-4 text-base text-white placeholder:text-white/60 outline-none backdrop-blur-sm focus:border-white/50 focus:ring-2 focus:ring-white/30"
            />
            <Button type="submit" disabled={busy} className="min-h-[48px] px-6 text-base">
              {busy ? (
                'Scanning…'
              ) : (
                <span className="inline-flex items-center gap-2">
                  <MagnifyingGlass size={18} weight="bold" /> Scan my site — free
                </span>
              )}
            </Button>
          </form>
          {error && <p className="mt-2 text-sm text-destructive-foreground">{error}</p>}

          <div className="mt-10 grid w-full max-w-2xl grid-cols-2 gap-4 sm:grid-cols-4">
            {[
              [`${PROOF.before} → ${PROOF.after}`, 'pages search engines could see'],
              [`${PROOF.healthBefore} → ${PROOF.healthAfter}`, 'site health score'],
              ['Under 60s', 'to get your score'],
              ['$0', 'to find out'],
            ].map(([stat, label]) => (
              <div key={label} className="rounded-lg border border-white/15 bg-white/5 p-3 backdrop-blur-sm">
                <p className="font-display text-lg font-bold tabular-nums text-white">{stat}</p>
                <p className="mt-0.5 text-[11px] leading-tight text-white/70">{label}</p>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] text-white/50">
            Real result for one Venturelyx customer, a South Florida pool service — see venturelyx.com for details.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-3xl px-6 py-16 text-center">
        <h2 className="font-display text-xl font-bold tracking-tight">What you&rsquo;ll get</h2>
        <div className="mt-6 grid gap-4 text-left sm:grid-cols-3">
          {[
            'A health score out of 100, same scoring ScaleSEO runs for paying customers.',
            'The specific pages and issues turning searchers away before they call.',
            'A clear next step — fix it yourself, or have Venturelyx set it up for you.',
          ].map((copy) => (
            <div key={copy} className="flex items-start gap-2 rounded-lg border border-border bg-surface p-4">
              <CheckCircle size={18} weight="fill" className="mt-0.5 shrink-0 text-success" />
              <p className="text-sm leading-relaxed text-muted-foreground">{copy}</p>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
