import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { INTERNAL_API_BASE } from '@/lib/config';
import { MetaPixel } from '@/components/MetaPixel';
import { GrowthScanResult, type ScanSummary } from './GrowthScanResult';

// One visitor's own results, not content — explicitly named in the SEO
// task as a page to keep out of indexing (noindex + robots; the robots.txt
// disallow for /growth-scan/ lives in app/robots.ts).
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

// Server-side existence check, so a scan that truly doesn't exist gets a
// real 404 response (Next's own notFound()) rather than a 200 page that
// just says "not found" in the body — routes/growthScans.ts's GET
// /growth-scan/:id/summary already scopes this to
// `WHERE id = $1 AND status = 'prospect'`, so an id that's wrong, never
// existed, or converted past 'prospect' all land here the same way.
// INTERNAL_API_BASE (not the public API_BASE) since this runs server-side
// on the same Docker network — see lib/config.ts's own comment on why.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function fetchSummary(id: string): Promise<ScanSummary | null> {
  // A malformed id (not a UUID at all) hits the API's zod validation and
  // comes back 400, not 404 — still "doesn't exist" as far as this page is
  // concerned, so it's checked here rather than surfacing as a 500 error
  // page for what's really just a bad URL.
  if (!UUID_RE.test(id) || !INTERNAL_API_BASE) return null;
  const res = await fetch(`${INTERNAL_API_BASE}/growth-scan/${id}/summary`, { cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`growth-scan summary failed with ${res.status}`);
  return res.json() as Promise<ScanSummary>;
}

export default async function GrowthScanResultPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const initial = await fetchSummary(id);
  if (!initial) notFound();

  return (
    <main className="min-h-screen bg-background">
      <MetaPixel />
      <div className="mx-auto flex min-h-screen max-w-lg flex-col items-center justify-center px-6 py-16 text-center">
        <img src="/brand/logo-full.png" alt="Venturelyx" className="mb-8 h-9 w-auto" />
        <p className="font-display text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          Free Growth Scan
        </p>
        <h1 className="mt-2 font-display text-2xl font-bold tracking-tight">Your results</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          See your site&rsquo;s health score and growth opportunities. No obligation.
        </p>
        <div className="mt-8 w-full rounded-xl border border-border bg-surface p-6 text-left shadow-sm">
          <GrowthScanResult scanId={id} initial={initial} />
        </div>
      </div>
    </main>
  );
}
