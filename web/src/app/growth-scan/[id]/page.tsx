import { notFound } from 'next/navigation';
import { INTERNAL_API_BASE } from '@/lib/config';
import { Card } from '@/components/ui/Card';
import { MetaPixel } from '@/components/MetaPixel';
import { GrowthScanResult, type ScanSummary } from './GrowthScanResult';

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

export default async function GrowthScanResultPage({
  params, searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ src?: string }>;
}) {
  const { id } = await params;
  const { src } = await searchParams;
  const initial = await fetchSummary(id);
  if (!initial) notFound();

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <MetaPixel />
      <Card className="w-full max-w-md p-8">
        <p className="font-display text-lg font-bold tracking-tight">Your Growth Scan results</p>
        <p className="mt-1 text-sm text-muted-foreground">
          See your site&rsquo;s health score and growth opportunities. No obligation.
        </p>
        <GrowthScanResult scanId={id} initial={initial} fromAd={src === 'ad'} />
      </Card>
    </main>
  );
}
