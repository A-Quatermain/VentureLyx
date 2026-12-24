'use client';

import { use, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { mutate } from 'swr';
import {
  ChartBar, UsersThree, FilePlus, ClockCounterClockwise, MapPin, Target, Plug,
  PencilSimple, Trash, Plus, CaretDown, Storefront, Megaphone, Star, Wrench, ArrowSquareOut,
  Code, Buildings, Robot, Lock,
} from '@phosphor-icons/react';
import { useApi, useRole, atLeast } from '@/lib/useApi';
import { apiFetch, ApiError } from '@/lib/api';
import { API_BASE } from '@/lib/config';
import type {
  SeoHealthDetail, SeoRanking, SeoCrawlHistoryEntry, ContentPage, SummaryResponse,
  CoverageGap, GscQueriesResponse, SeoSite, SeoIssueGroup, AiVisibilityResponse,
  CompetitorComparisonResponse, CompetitorComparisonEntry, AddCompetitorResult,
} from '@/lib/types';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Ring } from '@/components/ui/Ring';
import { Bar } from '@/components/ui/Bar';
import { Sparkline } from '@/components/ui/Sparkline';
import { SeverityBadge } from '@/components/ui/Badge';
import { StatStrip } from '@/components/ui/StatStrip';
import { toneSoft, healthTone } from '@/components/ui/tone';
import { CrawlButton } from '@/components/CrawlButton';
import { AIStreamPanel } from '@/components/AIStreamPanel';
import { SitePicker } from '@/components/SitePicker';
import { SiteDrawer } from '@/components/SiteDrawer';
import { ISSUE_GUIDANCE, FALLBACK_GUIDANCE, WHO_LABEL, AI_DRAFTABLE_CODES, SCHEMA_DRAFT_CODES, type WhoCanDo } from '@/lib/seoGuidance';

const TABS = ['Get Found', 'Scanner', 'Keywords', 'Coverage', 'Competitors', 'AI Page Builder', 'History'] as const;
type Tab = (typeof TABS)[number];
type PageKind = 'service_page' | 'location_page' | 'blog_post' | 'landing_page';

const SITES_KEY = '/seo/sites';

export default function ScaleSeoHealthPage({
  params,
}: {
  params: Promise<{ siteId: string }>;
}) {
  const { siteId } = use(params);
  const router = useRouter();
  const role = useRole();
  const canEdit = atLeast(role, 'admin');
  const { data: sites } = useApi<SeoSite[]>(SITES_KEY);
  const site = sites?.find((s) => s.id === siteId);

  const [tab, setTab] = useState<Tab>('Get Found');
  const [addingSite, setAddingSite] = useState(false);
  const [editingSite, setEditingSite] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Seeded by a Priority Action's "Fix this for me" — jumps to the AI Page
  // Builder with a topic already filled in, rather than a fake instant fix.
  const [builderKind, setBuilderKind] = useState<PageKind>('service_page');
  const [builderTopic, setBuilderTopic] = useState('');

  function onFixIssue(code: string, url?: string) {
    setBuilderKind('service_page');
    setBuilderTopic(url ? `Rewrite ${url} to lead with a direct answer (weak Q&A structure)` : `Fix SEO issue: ${code.replace(/_/g, ' ')}`);
    setTab('AI Page Builder');
  }

  function onBuildGap(serviceName: string, locationName: string) {
    setBuilderKind('location_page');
    setBuilderTopic(`${serviceName} in ${locationName}`);
    setTab('AI Page Builder');
  }

  async function onDelete() {
    if (!site) return;
    const named = [
      site.crawl_count > 0 ? `${site.crawl_count} crawl${site.crawl_count === 1 ? '' : 's'}` : null,
      site.page_count > 0 ? `${site.page_count} crawled page${site.page_count === 1 ? '' : 's'}` : null,
      site.issue_count > 0 ? `${site.issue_count} open issue${site.issue_count === 1 ? '' : 's'}` : null,
    ].filter(Boolean);
    const what = named.length > 0 ? named.join(', ') : 'its crawl history';
    if (!confirm(`Delete "${site.name}"? This permanently removes ${what}. This can't be undone.`)) return;

    setDeleting(true);
    setDeleteError(null);
    try {
      await apiFetch(`/seo/sites/${siteId}`, { method: 'DELETE' });
      await mutate(SITES_KEY);
      const remaining = (sites ?? []).filter((s) => s.id !== siteId);
      router.push(remaining.length > 0 ? `/scaleseo/${remaining[0]!.id}` : '/scaleseo');
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : 'Could not delete this site.');
      setDeleting(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        {sites ? <SitePicker sites={sites} currentSiteId={siteId} /> : <h1 className="font-display text-2xl font-bold tracking-tight">ScaleSEO</h1>}
        <div className="flex items-center gap-3">
          <Link href={`/scaleseo/${siteId}/pages`} className="text-sm font-medium text-primary hover:underline">
            View pages →
          </Link>
          <CrawlButton siteId={siteId} />
          {canEdit && (
            <>
              <Button variant="ghost" onClick={() => setAddingSite(true)} className="inline-flex items-center gap-1.5">
                <Plus size={14} weight="bold" /> Add site
              </Button>
              {site && (
                <>
                  <Button variant="ghost" onClick={() => setEditingSite(true)} className="inline-flex items-center gap-1.5">
                    <PencilSimple size={14} weight="bold" /> Edit
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={onDelete}
                    disabled={deleting}
                    className="inline-flex items-center gap-1.5 text-destructive"
                  >
                    <Trash size={14} weight="bold" /> {deleting ? 'Deleting…' : 'Delete'}
                  </Button>
                </>
              )}
            </>
          )}
        </div>
      </div>
      {deleteError && <p className="text-sm text-destructive">{deleteError}</p>}

      <div className="flex w-fit gap-1 rounded-full border border-border bg-surface p-1 shadow-sm">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
              tab === t ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      <SiteDrawer
        open={addingSite}
        onOpenChange={setAddingSite}
        defaultPrimary={(sites ?? []).length === 0}
        onSaved={(newSiteId) => router.push(`/scaleseo/${newSiteId}`)}
      />
      {site && (
        <SiteDrawer open={editingSite} onOpenChange={setEditingSite} site={site} onSaved={() => setEditingSite(false)} />
      )}

      {tab === 'Get Found' && <GetFoundTab siteId={siteId} onGoToTab={setTab} />}
      {tab === 'Scanner' && <ScannerTab siteId={siteId} onFixIssue={onFixIssue} />}
      {tab === 'Keywords' && <KeywordsTab siteId={siteId} />}
      {tab === 'Coverage' && <CoverageTab onBuildGap={onBuildGap} />}
      {tab === 'Competitors' && <CompetitorsTab siteId={siteId} />}
      {tab === 'AI Page Builder' && (
        <AIPageBuilderTab kind={builderKind} setKind={setBuilderKind} topic={builderTopic} setTopic={setBuilderTopic} />
      )}
      {tab === 'History' && <HistoryTab siteId={siteId} />}
    </div>
  );
}

const WHO_BADGE_CLASS: Record<WhoCanDo, string> = {
  diy: 'bg-muted text-muted-foreground',
  ai: 'bg-primary/10 text-primary',
  pro: 'bg-warning/10 text-warning',
};

function WhoBadge({ who }: { who: WhoCanDo }) {
  return (
    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${WHO_BADGE_CLASS[who]}`}>
      {who === 'diy' ? 'DIY' : who === 'ai' ? 'AI-assisted' : 'Needs a pro'}
    </span>
  );
}

// "Get Found" — the strategic, ordered-by-impact checklist. Deliberately
// separate from Scanner's Priority Actions: that tab explains individual
// crawl findings, this one is the bigger local-search picture (a free
// listing, the crawl findings as one line item, the content gap, reviews,
// and — only once those are real — paid traffic).
// Schema issues get their own checklist step (below), so "Fix what's broken"
// counts everything else — a crawl finding isn't double-counted across steps.
const SCHEMA_ISSUE_CODES = new Set([
  'missing_local_business_schema', 'incomplete_local_business_schema', 'missing_faq_schema',
]);

function GetFoundTab({ siteId, onGoToTab }: { siteId: string; onGoToTab: (tab: Tab) => void }) {
  const { data: health } = useApi<SeoHealthDetail>(`/seo/health/${siteId}`);
  const { data: gaps } = useApi<CoverageGap[]>('/seo/coverage-gaps');
  const { data: summary } = useApi<SummaryResponse>('/command/summary');

  const allIssues = health?.issues ?? [];
  const issues = allIssues.filter((i) => !SCHEMA_ISSUE_CODES.has(i.code));
  const schemaIssues = allIssues.filter((i) => SCHEMA_ISSUE_CODES.has(i.code));
  const whoCounts: Record<WhoCanDo, number> = { diy: 0, ai: 0, pro: 0 };
  for (const issue of issues) {
    const who = (ISSUE_GUIDANCE[issue.code] ?? FALLBACK_GUIDANCE).who;
    whoCounts[who] += 1;
  }
  const reviewCount = summary?.reputation.review_count ?? 0;
  const reviewsOn = moduleOn(summary, 'reviews');
  // Before the first crawl scores there are no findings to count — "0
  // findings, this step is done" would be a false all-clear.
  const scanned = health?.score?.health != null;
  const gapCount = gaps?.length ?? 0;
  // Already ranked by how many other services are missing in the same area
  // (api/src/routes/data.ts's /seo/coverage-gaps query) — highest-value
  // first is the existing sort, not a new one invented for this tab.
  const topGaps = (gaps ?? []).slice(0, 3);

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4">
        <p className="text-sm text-muted-foreground">
          Ordered by impact for a local service business — start at the top and work down.
        </p>
      </Card>

      <GetFoundStep
        n={1}
        icon={Storefront}
        title="Google Business Profile"
        who="diy"
        impact="Free, and the single biggest lever for local search."
      >
        <p>
          Claim it if you haven’t, then complete every section: photos, the service areas you cover,
          your real hours, and a clear description of what you do. This is what shows up on Google Maps
          and next to local search results — often before your website does.
        </p>
        <p className="mt-2 text-xs text-muted-foreground">
          Venturelyx doesn’t manage this today — it’s a free tool Google runs directly.
        </p>
        <a
          href="https://business.google.com/"
          target="_blank"
          rel="noreferrer"
          className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
        >
          Open Google Business Profile <ArrowSquareOut size={13} weight="bold" />
        </a>
      </GetFoundStep>

      <GetFoundStep
        n={2}
        icon={Wrench}
        title="Fix what’s broken"
        who={null}
        impact={scanned ? `${issues.length} finding${issues.length === 1 ? '' : 's'} from your last crawl.` : 'Available after your first scan.'}
      >
        {!scanned ? (
          <>
            <p>Findings will be listed here once the first scan finishes — Scanner shows its progress.</p>
            <Button variant="ghost" className="mt-3" onClick={() => onGoToTab('Scanner')}>
              Open Scanner
            </Button>
          </>
        ) : issues.length === 0 ? (
          <p>No open findings right now — this step is done.</p>
        ) : (
          <p>
            {whoCounts.diy > 0 && `${whoCounts.diy} you can fix yourself`}
            {whoCounts.diy > 0 && (whoCounts.ai > 0 || whoCounts.pro > 0) && ', '}
            {whoCounts.ai > 0 && `${whoCounts.ai} AI can draft for your approval`}
            {whoCounts.ai > 0 && whoCounts.pro > 0 && ', '}
            {whoCounts.pro > 0 && `${whoCounts.pro} need a developer`}
            {'. Each one in Priority Actions explains what it means and how to fix it.'}
          </p>
        )}
        {scanned && (
          <Button variant="ghost" className="mt-3" onClick={() => onGoToTab('Scanner')}>
            Open Priority Actions
          </Button>
        )}
      </GetFoundStep>

      <GetFoundStep
        n={3}
        icon={MapPin}
        title="Build the missing pages"
        who="ai"
        impact={`${gapCount} coverage gap${gapCount === 1 ? '' : 's'} — a service you offer with no page for a city you serve.`}
      >
        <p>Highest-value gaps first (the ones missing for the most services in the same area).</p>
        <Button variant="ghost" className="mt-3" onClick={() => onGoToTab('Coverage')}>
          Open Coverage
        </Button>
      </GetFoundStep>

      <GetFoundStep
        n={4}
        icon={Code}
        title="Add LocalBusiness and FAQ structured data"
        who="ai"
        impact={
          !scanned
            ? 'Available after your first scan.'
            : schemaIssues.length === 0
            ? 'In place on your last crawl.'
            : `${schemaIssues.length} finding${schemaIssues.length === 1 ? '' : 's'} — this is how search engines and AI answers read your name, address, phone, and services.`
        }
      >
        {!scanned ? (
          <p>We&apos;ll check your structured data on the first scan.</p>
        ) : schemaIssues.length === 0 ? (
          <p>No open findings here — this step is done.</p>
        ) : (
          <>
            <ul className="space-y-1">
              {schemaIssues.map((i) => (
                <li key={i.code} className="text-sm">
                  {(ISSUE_GUIDANCE[i.code] ?? FALLBACK_GUIDANCE).customerImpact}
                </li>
              ))}
            </ul>
            <Button variant="ghost" className="mt-3" onClick={() => onGoToTab('Scanner')}>
              Open Priority Actions
            </Button>
          </>
        )}
      </GetFoundStep>

      <GetFoundStep
        n={5}
        icon={Buildings}
        title="Consistent listings"
        who="diy"
        impact="Yelp, BBB, your local Chamber, and other local directories."
      >
        <p>
          The same name, address, and phone number everywhere — Google and AI answers both use
          agreement across these listings as a trust signal. Claim or update each one so none of
          them show an old address, a different phone number, or a closed status.
        </p>
        <p className="mt-2 text-xs text-muted-foreground">
          Venturelyx doesn’t manage these listings today — each is free to claim directly.
        </p>
      </GetFoundStep>

      <GetFoundStep
        n={6}
        icon={Star}
        title="Reviews"
        who={null}
        impact={
          !reviewsOn
            ? 'Not on your plan.'
            : reviewCount === 0
              ? 'No reviews yet.'
              : `${reviewCount} review${reviewCount === 1 ? '' : 's'} on file.`
        }
      >
        {!reviewsOn ? (
          // Locked, not empty: Reviews is its own module (lib/billingEntitlements.ts).
          // /reviews renders ModuleDisabledPage with the real upgrade options.
          <>
            <p className="inline-flex items-center gap-1.5 text-muted-foreground">
              <Lock size={13} weight="bold" /> Reviews isn&rsquo;t included in your current plan.
            </p>
            <p className="mt-2">
              Reviews that mention a real service and a real place still carry weight for local search —
              ask happy customers for one on your Google Business Profile.
            </p>
            <Link href="/reviews" className="mt-3 inline-block text-sm font-medium text-primary hover:underline">
              See plan options →
            </Link>
          </>
        ) : (
        <>
        <p>
          Asking is on you — every happy customer you ask for a review is worth more than one you
          don’t. Replying is where Venturelyx helps: AI can draft a reply to any review for you to
          approve, good or bad. Reviews that mention a real service and a real place (“fixed our
          pool heater in Coral Springs”) carry more weight than a generic star rating.
        </p>
        <Link href="/reviews" className="mt-3 inline-block text-sm font-medium text-primary hover:underline">
          Open Reviews →
        </Link>
        </>
        )}
      </GetFoundStep>

      <GoogleAdsStep topGaps={topGaps} />
    </div>
  );
}

function GetFoundStep({
  n,
  icon: Icon,
  title,
  who,
  impact,
  children,
}: {
  n: number;
  icon: typeof Storefront;
  title: string;
  who: WhoCanDo | null;
  impact: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="p-5">
      <div className="flex items-start gap-4">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 font-mono text-sm font-semibold text-primary">
          {n}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Icon size={16} weight="duotone" className="shrink-0 text-muted-foreground" />
            <p className="text-sm font-semibold">{title}</p>
            {who && <WhoBadge who={who} />}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{impact}</p>
          <div className="mt-3 text-sm text-foreground">{children}</div>
        </div>
      </div>
    </Card>
  );
}

// Last, deliberately: paid traffic landing on a weak site (no GBP, broken
// findings, missing pages, no reviews) wastes money, so this comes after
// those steps rather than being hidden until they're done — "optionally"
// per the brief, not blocked.
function GoogleAdsStep({ topGaps }: { topGaps: CoverageGap[] }) {
  return (
    <GetFoundStep
      n={7}
      icon={Megaphone}
      title="Google Ads (optional)"
      who="pro"
      impact="Paid and ongoing — most effective once the steps above are done."
    >
      <p>
        Unlike the steps above, this costs money every month for as long as it runs, and stops bringing
        in traffic the moment it stops. A realistic starting budget for a local service business is
        roughly <span className="font-medium">$500–$1,500/month</span> — enough to learn what
        works without betting the business on it. Treat that as a starting range to discuss with whoever
        runs the campaign, not a guarantee of results.
      </p>
      {topGaps.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Sensible first campaigns, from your real coverage gaps
          </p>
          <ul className="mt-1.5 space-y-1">
            {topGaps.map((g) => (
              <li key={`${g.catalog_item_id}-${g.location_id}`} className="text-sm">
                “{g.service_name} in {g.location_name}”
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-3 rounded-lg bg-muted p-3 text-xs text-muted-foreground">
        Venturelyx doesn’t manage ad campaigns today. This is guidance to bring to whoever runs your
        ads — not a service we provide.
      </p>
    </GetFoundStep>
  );
}

const SUBSCORE_LABELS = {
  technical: 'Technical',
  content: 'Content',
  local_seo: 'Local SEO',
  ai_visibility: 'AI Visibility',
  reviews: 'Reviews',
  performance: 'Performance',
} as const;

function ScannerTab({ siteId, onFixIssue }: { siteId: string; onFixIssue: (code: string, url?: string) => void }) {
  // No score yet (brand-new site, or a crawl just queued) — poll until one
  // lands instead of leaving a static "waiting" sentence up; stops itself
  // the moment a real score arrives.
  const { data, isLoading, error } = useApi<SeoHealthDetail>(`/seo/health/${siteId}`, {
    refreshInterval: (latest) => (latest && latest.score?.health == null ? 3000 : 0),
  });
  const { data: rankings } = useApi<SeoRanking[]>('/seo/rankings');
  const { data: summary } = useApi<SummaryResponse>('/command/summary');
  // Polled alongside health while unscored, so queued -> running -> failed
  // shows up without a reload.
  const { data: sites } = useApi<SeoSite[]>(SITES_KEY, {
    refreshInterval: data && data.score?.health == null ? 3000 : 0,
  });
  const site = sites?.find((s) => s.id === siteId);

  // Surfaces the first real finding the moment a crawl we were watching
  // finishes — "undefined" (never observed) vs "null" (observed, still
  // running) matters here: only a transition actually seen while this tab
  // was open counts as "just finished," not simply loading an
  // already-scored site.
  const [justFinished, setJustFinished] = useState(false);
  const prevHealthRef = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    const health = data?.score?.health ?? null;
    if (prevHealthRef.current === null && health !== null) setJustFinished(true);
    prevHealthRef.current = health;
  }, [data?.score?.health]);

  if (isLoading) return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  if (error || !data) {
    return (
      <Card className="p-4">
        <p className="text-sm text-destructive">
          {error instanceof Error ? error.message : 'Could not load this site.'}
        </p>
      </Card>
    );
  }

  const { score, issues, trend } = data;
  const topIssue = issues[0];
  const avgRating = summary?.reputation.avg_rating != null ? Number(summary.reputation.avg_rating) : null;
  const reviewCount = summary?.reputation.review_count ?? 0;
  const reviewsScore = reviewCount > 0 && avgRating != null ? Math.round((avgRating / 5) * 100) : null;
  const reviewsOn = moduleOn(summary, 'reviews');
  const scored = score != null && score.health !== null;

  const subscores: Array<{ key: keyof typeof SUBSCORE_LABELS; value: number | null; sub?: string }> = [
    { key: 'technical', value: score?.technical ?? null },
    { key: 'content', value: score?.content ?? null },
    { key: 'local_seo', value: score?.local_seo ?? null },
    { key: 'ai_visibility', value: score?.ai_visibility ?? null, sub: score?.ai_visibility == null ? 'first check runs weekly' : undefined },
    // Hidden, not shown empty, when Reviews isn't on this org's plan.
    ...(reviewsOn
      ? [{ key: 'reviews' as const, value: reviewsScore, sub: reviewCount > 0 ? `${avgRating}★ · ${reviewCount} reviews` : 'no reviews yet' }]
      : []),
    { key: 'performance', value: score?.performance ?? null },
  ];

  return (
    <div className="flex flex-col gap-4">
      {justFinished && score?.health != null && (
        <Card className="overflow-hidden border-primary/30 bg-primary/5 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-foreground">
                Your first scan is done — health score {score.health}/100
              </p>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {topIssue
                  ? `Top finding: ${topIssue.code.replace(/_/g, ' ')} on ${topIssue.pages} page${topIssue.pages === 1 ? '' : 's'}.`
                  : 'No issues found on the first pass — nice start.'}
              </p>
            </div>
            <button
              onClick={() => setJustFinished(false)}
              className="shrink-0 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              Dismiss
            </button>
          </div>
        </Card>
      )}

      <Card className="p-6">
        {score && score.health !== null ? (
          <div className="flex flex-col items-center gap-8 lg:flex-row lg:items-center lg:justify-center">
            <div className="flex shrink-0 flex-col items-center">
              <Ring score={score.health} size={196} strokeWidth={16} label="SEO Health" />
            </div>
            <div className="grid w-full max-w-md grid-cols-1 gap-4 sm:grid-cols-2">
              {subscores.map((s) => (
                <Bar
                  key={s.key}
                  label={SUBSCORE_LABELS[s.key]}
                  valueText={s.value ?? '—'}
                  percent={s.value ?? 0}
                  sub={s.sub}
                />
              ))}
            </div>
          </div>
        ) : (
          <CrawlPending siteId={siteId} site={site} />
        )}
        {score?.computed_at && (
          <p className="mt-6 text-center text-xs text-muted-foreground">
            Checked {new Date(score.computed_at).toLocaleString()}
          </p>
        )}
      </Card>

      {/* Stats, trend and findings only mean something once a crawl has
          scored — before that they'd be a row of zeros and a false "No open
          issues". The gauge card above already says what's happening. */}
      {scored && (
        <>
          <StatStrip
            stats={[
              { label: 'Pages checked', value: String(score?.pages_crawled ?? score?.pages ?? 0) },
              { label: 'Broken links', value: String(score?.broken_links ?? 0) },
              { label: 'Things to fix', value: String(issues.length) },
            ]}
          />

          <Card className="p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Health trend</p>
            <div className="mt-2">
              <Sparkline points={trend} />
            </div>
          </Card>

          <Card className="p-0">
            <div className="flex items-center gap-2 border-b border-border px-4 py-3">
              <p className="text-sm font-semibold">Priority Actions</p>
            </div>
            {issues.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">No open issues.</p>
            ) : (
              <ul className="divide-y divide-border">
                {issues.map((issue) => (
                  <IssueRow key={issue.code} issue={issue} siteId={siteId} onFixIssue={onFixIssue} />
                ))}
              </ul>
            )}
          </Card>
        </>
      )}

      <Card className="overflow-x-auto p-0">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <MapPin size={16} className="text-muted-foreground" />
          <p className="text-sm font-semibold">Local Rankings</p>
        </div>
        {!rankings || rankings.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">
            No local rankings yet — this needs a rank-tracking source connected.
          </p>
        ) : (
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead>
              <tr className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2 font-medium">Area</th>
                <th className="px-4 py-2 font-medium">Phrase</th>
                <th className="px-4 py-2 text-right font-medium">Position</th>
                <th className="px-4 py-2 text-right font-medium">Trend</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rankings.map((r) => (
                <tr key={`${r.phrase}-${r.location_name}`}>
                  <td className="px-4 py-3">{r.location_name}</td>
                  <td className="px-4 py-3 text-muted-foreground">{r.phrase}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums" data-numeric>
                    {r.position ?? '—'}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums" data-numeric>
                    {r.movement == null || r.movement === 0 ? (
                      <span className="text-muted-foreground">—</span>
                    ) : r.movement > 0 ? (
                      <span className="text-success">▲ {r.movement}</span>
                    ) : (
                      <span className="text-destructive">▼ {Math.abs(r.movement)}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <AiAnswerChecksCard siteId={siteId} />

      {/* Grounded in crawl findings — with no crawl there's nothing to rank. */}
      {scored && (
        <AIStreamPanel
          path="/ai/seo-recommendations/stream"
          body={{ siteId }}
          title="AI Recommendation"
          triggerLabel="What should I fix first?"
        />
      )}
    </div>
  );
}

// organizations.modules: an absent key means DISABLED now — only an
// explicit true turns it on (api/src/lib/moduleAccess.ts's moduleGate).
function moduleOn(summary: SummaryResponse | undefined, key: string): boolean {
  return summary?.org.modules?.[key] === true;
}

// Gauge-card body before a site's first score. Reads the site's latest
// seo.crawl job (job_queue) — seo_crawls only gets a row once a crawl
// finishes, so it can't tell queued from running from failed.
function CrawlPending({ siteId, site }: { siteId: string; site: SeoSite | undefined }) {
  const state = site?.crawl_job_state ?? null;

  if (state === 'failed' || state === 'dead' || state === 'cancelled') {
    return (
      <div className="flex flex-col items-center py-8 text-center">
        <p className="text-sm font-medium text-foreground">The last scan didn&apos;t finish</p>
        <p className="mt-1 max-w-sm text-xs text-muted-foreground">
          {state === 'failed'
            ? 'It will retry automatically shortly.'
            : 'Check the site address is reachable, then run a check.'}
          {site?.crawl_job_error && <span className="mt-1 block font-mono text-muted-foreground/70">{site.crawl_job_error.slice(0, 160)}</span>}
        </p>
        <div className="mt-4"><CrawlButton siteId={siteId} /></div>
      </div>
    );
  }

  if (state === null && site) {
    return (
      <div className="flex flex-col items-center py-8 text-center">
        <p className="text-sm font-medium text-foreground">Not scanned yet</p>
        <p className="mt-1 max-w-sm text-xs text-muted-foreground">
          This site hasn&apos;t been scanned yet. Run a check and the score and first findings will appear here.
        </p>
        <div className="mt-4"><CrawlButton siteId={siteId} /></div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center py-8">
      <div className="flex gap-1.5" aria-hidden>
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="h-2 w-2 animate-pulse rounded-full bg-primary"
            style={{ animationDelay: `${i * 150}ms` }}
          />
        ))}
      </div>
      <p className="mt-4 text-sm text-muted-foreground">
        {state === 'queued'
          ? 'Crawl queued — starting shortly…'
          : state === 'succeeded'
            // The worker writes the score as it finishes; this is just the gap
            // between the sites poll and the health poll catching up.
            ? 'Finishing up…'
            : 'Crawling your site…'}
      </p>
      <p className="mt-1 max-w-xs text-center text-xs text-muted-foreground/70">
        This usually takes a minute or two. The score and first findings will appear here as soon as
        it&apos;s done.
      </p>
    </div>
  );
}

// A SAMPLE of what a configured LLM said when asked a real local-search
// query — never a ranking, never a guarantee of placement. Populated weekly
// (api/src/worker/aiVisibilityCheck.ts), not per-crawl, so an empty list
// before the first run is expected, not an error.
function AiAnswerChecksCard({ siteId }: { siteId: string }) {
  const { data } = useApi<AiVisibilityResponse>(`/seo/ai-visibility/${siteId}`);
  const checks = data?.answerChecks ?? [];

  return (
    <Card className="p-0">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <Robot size={16} className="text-muted-foreground" />
        <p className="text-sm font-semibold">AI Answer Checks</p>
      </div>
      <div className="border-b border-border bg-muted/40 px-4 py-2.5">
        <p className="text-xs text-muted-foreground">
          A sample of how one AI model answered a real local-search question — not a ranking and
          not a guarantee your business gets mentioned. Checked weekly.
        </p>
      </div>
      {checks.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">
          No checks yet — these run weekly once this site has services and cities on file.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {checks.map((c) => (
            <li key={`${c.query}-${c.checked_at}`} className="flex flex-col gap-1 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-medium">“{c.query}”</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {c.model} · {new Date(c.checked_at).toLocaleDateString()}
                  {c.competitors.length > 0 && ` · mentioned instead: ${c.competitors.slice(0, 3).join(', ')}`}
                </p>
              </div>
              <div className="shrink-0">
                {c.mentioned ? (
                  <span className="rounded-full bg-success/10 px-2.5 py-1 text-xs font-medium text-success">
                    Mentioned{c.position ? ` · #${c.position}` : ''}
                  </span>
                ) : (
                  <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
                    Not mentioned
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// Every finding already says what's wrong (the row itself); expanding it
// answers the actual question an owner has — what does this mean, why does
// it matter, how long will it take, and can Venturelyx do it or do they
// need to find someone. ISSUE_GUIDANCE is keyed by the crawler's own fixed
// issue vocabulary (workers/seo/scoring.py), not generated per-row.
function IssueRow({
  issue, siteId, onFixIssue,
}: {
  issue: SeoIssueGroup;
  siteId: string;
  onFixIssue: (code: string, url?: string) => void;
}) {
  const role = useRole();
  const canApply = atLeast(role, 'staff'); // matches POST /seo/content-pages's own role requirement
  const [open, setOpen] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);
  const guidance = ISSUE_GUIDANCE[issue.code] ?? FALLBACK_GUIDANCE;
  // AI genuinely drafts something real for these (title/meta/schema,
  // grounded in that page's own crawled data) — everything else auto_fixable
  // gets an honest "How to fix" that just opens the guidance below, since
  // there's no real per-image or per-canonical draft to ground (see
  // lib/seoGuidance.ts's AI_DRAFTABLE_CODES comment). weak_qa_structure is
  // the one exception: it's a real full-page-body rewrite, so it still
  // jumps to the AI Page Builder via onFixIssue.
  const canAiDraft = AI_DRAFTABLE_CODES.has(issue.code);
  const targetUrl = issue.examples[0];

  function onDraftTextChange(text: string) {
    setDraftText(text);
    if (!text) { setApplied(false); setApplyError(null); } // a fresh draft run cleared it
  }

  // Parses exactly what buildSeoTitleMetaPrompt / buildSeoSchemaPrompt
  // (api/src/routes/ai.ts) are instructed to output — "Title: ..." /
  // "Meta description: ..." lines, or one fenced ```json JSON-LD block.
  // Null means the model didn't follow the format; surfaced as an error
  // rather than saving something wrong.
  function parseDraft(): { title?: string | null; meta_description?: string | null; schema_jsonld?: Record<string, unknown> | null } | null {
    if (SCHEMA_DRAFT_CODES.has(issue.code)) {
      const fenced = draftText.match(/```(?:json)?\s*([\s\S]*?)```/i);
      const raw = (fenced?.[1] ?? draftText).trim();
      try {
        const parsed = JSON.parse(raw);
        return typeof parsed === 'object' && parsed !== null ? { schema_jsonld: parsed } : null;
      } catch {
        return null;
      }
    }
    const titleMatch = draftText.match(/^Title:\s*(.+)$/m);
    const metaMatch = draftText.match(/^Meta description:\s*(.+)$/m);
    if (!titleMatch && !metaMatch) return null;
    return { title: titleMatch?.[1]?.trim() || null, meta_description: metaMatch?.[1]?.trim() || null };
  }

  async function onApply() {
    const parsed = parseDraft();
    if (!parsed) { setApplyError("Could not read that draft's format — try drafting again."); return; }
    setApplying(true);
    setApplyError(null);
    try {
      await apiFetch('/seo/content-pages', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'seo_fix',
          url: targetUrl,
          title: parsed.title ?? null,
          meta_description: parsed.meta_description ?? null,
          schema_jsonld: parsed.schema_jsonld ?? null,
          generated_by: `ai:seo_issue_fix:${issue.code}`,
        }),
      });
      await mutate(CONTENT_PAGES_KEY);
      setApplied(true);
    } catch (err) {
      setApplyError(err instanceof ApiError ? err.message : 'Could not save this draft.');
    } finally {
      setApplying(false);
    }
  }

  return (
    <li className="p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <button
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-start gap-3 text-left"
        >
          <SeverityBadge severity={issue.severity} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">
              {issue.code.replace(/_/g, ' ')}
              <span className="text-muted-foreground"> — {issue.pages} pages</span>
            </p>
            {issue.example_detail && (
              <p className="mt-0.5 truncate text-xs text-muted-foreground">{issue.example_detail}</p>
            )}
          </div>
          <CaretDown
            size={14}
            weight="bold"
            className={`mt-1 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </button>
        {issue.auto_fixable && canAiDraft && targetUrl && (
          <Button variant="ai" className="shrink-0" onClick={() => setDrafting((v) => !v)}>
            Draft this fix
          </Button>
        )}
        {issue.auto_fixable && issue.code === 'weak_qa_structure' && (
          <Button variant="ai" className="shrink-0" onClick={() => onFixIssue(issue.code, targetUrl)}>
            Rewrite with AI
          </Button>
        )}
        {issue.auto_fixable && !canAiDraft && issue.code !== 'weak_qa_structure' && (
          <Button variant="ghost" className="shrink-0" onClick={() => setOpen(true)}>
            How to fix
          </Button>
        )}
      </div>

      {drafting && targetUrl && (
        <div className="mt-3 ml-0 sm:ml-9">
          <AIStreamPanel
            key={`${issue.code}-${targetUrl}`}
            path="/ai/seo-issue-fix/stream"
            body={{ siteId, code: issue.code, url: targetUrl }}
            title={`Draft for ${targetUrl}`}
            triggerLabel="Draft this"
            autoStart
            onTextChange={onDraftTextChange}
          />
          <p className="mt-1 text-xs text-muted-foreground/70">
            Copy this into the page{issue.pages > 1 ? ` (shown for ${targetUrl} — the other ${issue.pages - 1} affected page(s) need their own draft)` : ''}
            {canApply ? ', or save it below so it isn’t lost.' : '.'}
          </p>
          {canApply && draftText.trim() && (
            <div className="mt-2 flex items-center gap-3">
              <Button variant="ghost" onClick={onApply} disabled={applying || applied}>
                {applying ? 'Saving…' : applied ? 'Saved' : 'Save this draft'}
              </Button>
              {applied && (
                <span className="text-sm text-success">
                  Saved to Drafted pages — still needs to be put onto the live page yourself.
                </span>
              )}
              {applyError && <span className="text-sm text-destructive">{applyError}</span>}
            </div>
          )}
        </div>
      )}

      {open && (
        <div className="mt-3 ml-0 space-y-3 rounded-lg bg-muted p-4 text-sm sm:ml-9">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">What to do</p>
            <WhoBadge who={guidance.who} />
          </div>
          <p>
            <span className="font-medium text-foreground">What this means for your customers: </span>
            {guidance.customerImpact}
          </p>
          <p>
            <span className="font-medium text-foreground">Why it matters: </span>
            {guidance.whyItMatters}
          </p>
          <div>
            <p className="font-medium text-foreground">Steps:</p>
            <ol className="mt-1 list-decimal space-y-0.5 pl-5">
              {guidance.steps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
          </div>
          <p className="text-xs text-muted-foreground">
            Roughly: {guidance.timeEstimate} — {WHO_LABEL[guidance.who]}
          </p>
        </div>
      )}
    </li>
  );
}

type GscSort = 'impressions' | 'position';

// Real query-level performance straight from Google Search Console — no
// fabricated ranking data. An org that hasn't connected GSC gets a connect
// prompt here, never plausible-looking numbers nobody generated.
function KeywordsTab({ siteId }: { siteId: string }) {
  const [sort, setSort] = useState<GscSort>('impressions');
  const { data, isLoading, error } = useApi<GscQueriesResponse>(`/seo/gsc-queries/${siteId}?sort=${sort}`);
  const role = useRole();
  const canConnect = atLeast(role, 'admin');

  return (
    <Card className="overflow-x-auto p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <ChartBar size={16} className="text-muted-foreground" />
          <p className="text-sm font-semibold">Keywords (Google Search Console, last 28 days)</p>
        </div>
        {data?.connected && (
          <div className="flex gap-1 text-xs">
            {(['impressions', 'position'] as const).map((s) => (
              <button
                key={s}
                onClick={() => setSort(s)}
                className={`rounded-full px-2.5 py-1 font-medium capitalize transition-colors ${
                  sort === s ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'
                }`}
              >
                Sort: {s}
              </button>
            ))}
          </div>
        )}
      </div>
      {isLoading ? (
        <p className="p-4 text-sm text-muted-foreground">Loading…</p>
      ) : error ? (
        <p className="p-4 text-sm text-destructive">Could not load keyword data.</p>
      ) : !data?.connected ? (
        <div className="flex flex-col items-center gap-3 p-8 text-center">
          <Plug size={24} className="text-muted-foreground" />
          {data?.status === 'error' ? (
            <p className="max-w-sm text-sm text-muted-foreground">
              Google stopped accepting the saved Search Console connection — reconnect it in Settings to
              keep seeing real phrases, impressions, clicks and position.
            </p>
          ) : (
            <p className="max-w-sm text-sm text-muted-foreground">
              Connect Google Search Console to see real phrases this site already ranks for — actual
              impressions, clicks and position, not estimates.
            </p>
          )}
          {canConnect ? (
            <Button onClick={() => { window.location.href = `${API_BASE}/integrations/gsc/oauth/start`; }}>
              {data?.status === 'error' ? 'Reconnect Google Search Console' : 'Connect Google Search Console'}
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground/70">Ask an admin to {data?.status === 'error' ? 'reconnect it' : 'connect it'} in Settings.</p>
          )}
        </div>
      ) : data.rows.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">
          Connected, but no query data has landed yet — the first sync can take up to a day.
        </p>
      ) : (
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-2 font-medium">Query</th>
              <th className="px-4 py-2 font-medium">Page</th>
              <th className="px-4 py-2 text-right font-medium">Impressions</th>
              <th className="px-4 py-2 text-right font-medium">Clicks</th>
              <th className="px-4 py-2 text-right font-medium">CTR</th>
              <th className="px-4 py-2 text-right font-medium">Avg. position</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {data.rows.map((k) => (
              <tr key={`${k.query}-${k.page}`}>
                <td className="px-4 py-3">{k.query}</td>
                <td className="max-w-[280px] truncate px-4 py-3 text-muted-foreground">{k.page}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums" data-numeric>
                  {k.impressions.toLocaleString()}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-muted-foreground" data-numeric>
                  {k.clicks.toLocaleString()}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-muted-foreground" data-numeric>
                  {k.ctr != null ? `${(Number(k.ctr) * 100).toFixed(1)}%` : '—'}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums" data-numeric>
                  {k.position ?? '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

// Genuine coverage gaps: catalog_items x locations, crossed into
// market_targets server-side and marked covered/uncovered by
// workers/seo/coverage.py matching real crawled pages — nothing invented,
// no estimated traffic or search volume, just the gap itself. Ranked by how
// many other services are missing in the same area, same as the signals
// coverage.py writes into the Command Center.
function CoverageTab({ onBuildGap }: { onBuildGap: (serviceName: string, locationName: string) => void }) {
  const { data, isLoading, error } = useApi<CoverageGap[]>('/seo/coverage-gaps');
  const role = useRole();
  const canBuild = atLeast(role, 'staff');

  return (
    <Card className="overflow-x-auto p-0">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <Target size={16} className="text-muted-foreground" />
        <p className="text-sm font-semibold">Coverage gaps</p>
      </div>
      {isLoading ? (
        <p className="p-4 text-sm text-muted-foreground">Loading…</p>
      ) : error ? (
        <p className="p-4 text-sm text-destructive">Could not load coverage gaps.</p>
      ) : !data || data.length === 0 ? (
        <div className="p-4 text-sm text-muted-foreground">
          <p>
            No gaps found — either every service has a page for every place you serve, or your{' '}
            <Link href="/operate/catalog" className="font-medium text-primary hover:underline">
              catalog
            </Link>{' '}
            and{' '}
            <Link href="/settings#service-area" className="font-medium text-primary hover:underline">
              service area
            </Link>{' '}
            aren&apos;t set up yet.
          </p>
          <p className="mt-1">A freshly-added service or location also needs a crawl to run before its coverage is known.</p>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {data.map((g) => (
            <li key={`${g.catalog_item_id}-${g.location_id}`} className="flex items-center justify-between gap-3 p-4">
              <p className="min-w-0 text-sm">
                You offer <span className="font-medium">{g.service_name}</span> and serve{' '}
                <span className="font-medium">{g.location_name}</span>, but have no page targeting it.
                {g.uncovered_in_location > 1 && (
                  <span className="text-muted-foreground"> ({g.uncovered_in_location} services missing here.)</span>
                )}
              </p>
              {canBuild && (
                <Button variant="ai" className="shrink-0" onClick={() => onBuildGap(g.service_name, g.location_name)}>
                  Build this page
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

const COMPETITOR_SCORE_LABELS: Record<keyof NonNullable<CompetitorComparisonEntry['scores']>, string> = {
  technical: 'Technical', content: 'Content', local: 'Local / AI visibility', performance: 'Performance',
};

function CompetitorsTab({ siteId }: { siteId: string }) {
  const key = `/seo/competitors/${siteId}/comparison`;
  const { data, isLoading, error } = useApi<CompetitorComparisonResponse>(key, {
    refreshInterval: (latest) =>
      latest?.competitors.some((c) => c.status === 'queued' || c.status === 'running') ? 4000 : 0,
  });
  const role = useRole();
  const canEdit = atLeast(role, 'manager');

  const [adding, setAdding] = useState(false);
  const [addName, setAddName] = useState('');
  const [addDomain, setAddDomain] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const competitors = data?.competitors ?? [];
  const atLimit = competitors.length >= 3;

  async function onAdd(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setAddError(null);
    try {
      await apiFetch<AddCompetitorResult>(`/seo/competitors/${siteId}`, {
        method: 'POST',
        body: JSON.stringify({ name: addName, domain: addDomain }),
      });
      setAddName('');
      setAddDomain('');
      setAdding(false);
      await mutate(key);
    } catch (err) {
      setAddError(err instanceof ApiError ? err.message : 'Could not add this competitor.');
    } finally {
      setSubmitting(false);
    }
  }

  async function onRemove(id: string, name: string) {
    if (!confirm(`Stop tracking "${name}"? This removes its crawl history too.`)) return;
    setBusyId(id);
    try {
      await apiFetch(`/seo/competitors/${id}`, { method: 'DELETE' });
      await mutate(key);
    } finally {
      setBusyId(null);
    }
  }

  async function onRescan(id: string) {
    setBusyId(id);
    try {
      await apiFetch(`/seo/competitors/${id}/rescan`, { method: 'POST' });
      await mutate(key);
    } finally {
      setBusyId(null);
    }
  }

  const anyScanned = competitors.some((c) => c.status === 'ok');

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <UsersThree size={16} className="mt-0.5 text-muted-foreground" />
            <div>
              <p className="text-sm font-semibold">Competitors</p>
              <p className="mt-1 max-w-xl text-xs text-muted-foreground">
                Compares on-page and technical factors from a public crawl of up to 25 pages. It does not
                measure a competitor&rsquo;s rankings, traffic, conversions, or backlinks.
              </p>
            </div>
          </div>
          {canEdit && !atLimit && (
            <Button variant="ghost" onClick={() => setAdding((v) => !v)} className="inline-flex shrink-0 items-center gap-1.5">
              <Plus size={14} weight="bold" /> Add competitor
            </Button>
          )}
        </div>

        {adding && (
          <form onSubmit={onAdd} className="mt-4 flex flex-wrap items-start gap-2 border-t border-border pt-4">
            <input
              value={addName}
              onChange={(e) => setAddName(e.target.value)}
              placeholder="Competitor name"
              required
              className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm"
            />
            <input
              value={addDomain}
              onChange={(e) => setAddDomain(e.target.value)}
              placeholder="competitor.com"
              required
              className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm"
            />
            <Button type="submit" disabled={submitting} className="shrink-0">
              {submitting ? 'Adding…' : 'Add'}
            </Button>
            {addError && <p className="w-full text-sm text-destructive">{addError}</p>}
          </form>
        )}
        {atLimit && canEdit && (
          <p className="mt-3 text-xs text-muted-foreground">Up to 3 competitors per site — remove one to add another.</p>
        )}
      </Card>

      {isLoading ? (
        <Card className="p-4"><p className="text-sm text-muted-foreground">Loading…</p></Card>
      ) : error ? (
        <Card className="p-4"><p className="text-sm text-destructive">Could not load competitor data.</p></Card>
      ) : competitors.length === 0 ? (
        <Card className="flex flex-col items-center gap-2 p-8 text-center">
          <UsersThree size={24} className="text-muted-foreground" />
          <p className="max-w-sm text-sm text-muted-foreground">
            No competitors tracked yet. Add one by domain to see how your site compares — technical health,
            content coverage, and what they do that you don&rsquo;t.
          </p>
        </Card>
      ) : (
        competitors.map((c) => <CompetitorCard key={c.id} c={c} canEdit={canEdit} busy={busyId === c.id} onRemove={onRemove} onRescan={onRescan} />)
      )}

      {anyScanned && (
        <AIStreamPanel
          path="/ai/competitor-critique/stream"
          body={{ siteId }}
          title="Competitor Critique"
          triggerLabel="What should we do about this?"
        />
      )}
    </div>
  );
}

function CompetitorCard({
  c, canEdit, busy, onRemove, onRescan,
}: {
  c: CompetitorComparisonEntry;
  canEdit: boolean;
  busy: boolean;
  onRemove: (id: string, name: string) => void;
  onRescan: (id: string) => void;
}) {
  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div>
          <p className="text-sm font-semibold">{c.name}</p>
          <p className="text-xs text-muted-foreground">{c.domain}</p>
        </div>
        <div className="flex items-center gap-2">
          <CompetitorStatusBadge c={c} />
          {canEdit && (
            <>
              <Button
                variant="ghost"
                onClick={() => onRescan(c.id)}
                disabled={busy || c.status === 'queued' || c.status === 'running'}
                className="inline-flex min-h-0 items-center gap-1.5 px-2.5 py-1.5 text-xs"
              >
                <ClockCounterClockwise size={13} weight="bold" /> Re-scan
              </Button>
              <Button
                variant="ghost"
                onClick={() => onRemove(c.id, c.name)}
                disabled={busy}
                className="inline-flex min-h-0 items-center gap-1.5 px-2.5 py-1.5 text-xs text-destructive"
              >
                <Trash size={13} weight="bold" /> Remove
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="p-4">
        {c.status === 'none' || c.status === 'queued' || c.status === 'running' ? (
          <p className="text-sm text-muted-foreground">
            {c.status === 'running' ? 'Crawl running…' : 'Crawl queued — this can take a minute.'}
          </p>
        ) : c.status === 'robots_blocked' ? (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Lock size={14} /> This domain&rsquo;s robots.txt blocks our crawler. We don&rsquo;t work around
            that, so there&rsquo;s nothing to show.
          </p>
        ) : c.status === 'error' ? (
          <p className="text-sm text-destructive">Crawl failed{c.error ? `: ${c.error}` : ''}.</p>
        ) : (
          <div className="flex flex-col gap-4">
            {c.scores && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {(Object.keys(COMPETITOR_SCORE_LABELS) as Array<keyof typeof COMPETITOR_SCORE_LABELS>).map((k) => {
                  const value = c.scores![k];
                  const gap = c.gaps?.[k] ?? null;
                  return (
                    <Bar
                      key={k}
                      label={COMPETITOR_SCORE_LABELS[k]}
                      valueText={value ?? '—'}
                      percent={value ?? 0}
                      tone={value != null ? healthTone(value) : 'muted'}
                      sub={
                        gap == null ? undefined
                          : gap > 0 ? `${gap} ahead of you`
                          : gap < 0 ? `${Math.abs(gap)} behind you`
                          : 'tied with you'
                      }
                    />
                  );
                })}
              </div>
            )}

            {(c.content_gap.length > 0 || c.content_ahead.length > 0) && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {c.content_gap.length > 0 && (
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      Topics they cover that you don&rsquo;t
                    </p>
                    <ul className="mt-1 space-y-0.5">
                      {c.content_gap.map((p) => (
                        <li key={p.url} className="truncate text-sm text-destructive" title={p.url}>{p.title ?? p.url}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {c.content_ahead.length > 0 && (
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      Topics you cover that they don&rsquo;t
                    </p>
                    <ul className="mt-1 space-y-0.5">
                      {c.content_ahead.map((p) => (
                        <li key={p.url} className="truncate text-sm text-success" title={p.url}>{p.title ?? p.url}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-x-6 gap-y-2 border-t border-border pt-3 text-xs text-muted-foreground">
              {c.schema_gap.length > 0 && (
                <span>Schema they have, you don&rsquo;t: <span className="text-destructive">{c.schema_gap.join(', ')}</span></span>
              )}
              {c.schema_ahead.length > 0 && (
                <span>Schema you have, they don&rsquo;t: <span className="text-success">{c.schema_ahead.join(', ')}</span></span>
              )}
              {c.avg_response_ms != null && <span>Avg. response: {c.avg_response_ms}ms</span>}
              {c.mobile_viewport && (
                <span>Mobile viewport tag: {c.mobile_viewport.pages_with}/{c.mobile_viewport.pages_checked} pages</span>
              )}
              {c.sitemap_page_count != null && (
                <span>Sitemap: {c.sitemap_page_count} {c.sitemap_is_index ? 'sub-sitemap(s)' : 'page(s)'} listed</span>
              )}
              <span>{c.pages_crawled} page(s) crawled{c.crawled_at ? ` · ${new Date(c.crawled_at).toLocaleDateString()}` : ''}</span>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

function CompetitorStatusBadge({ c }: { c: CompetitorComparisonEntry }) {
  const label: Record<CompetitorComparisonEntry['status'], string> = {
    none: 'Not yet scanned', queued: 'Queued', running: 'Running',
    ok: 'Scanned', error: 'Failed', robots_blocked: 'Blocked by robots.txt',
  };
  const tone =
    c.status === 'ok' ? 'success'
    : c.status === 'error' ? 'destructive'
    : c.status === 'robots_blocked' ? 'warning'
    : 'muted';
  return (
    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${toneSoft[tone]}`}>
      {label[c.status]}
    </span>
  );
}

const PAGE_KINDS: PageKind[] = ['service_page', 'location_page', 'blog_post', 'landing_page'];
const CONTENT_PAGES_KEY = '/seo/content-pages';

function AIPageBuilderTab({
  kind,
  setKind,
  topic,
  setTopic,
}: {
  kind: PageKind;
  setKind: (k: PageKind) => void;
  topic: string;
  setTopic: (t: string) => void;
}) {
  const role = useRole();
  const canEdit = atLeast(role, 'staff');
  const { data: pages, isLoading } = useApi<ContentPage[]>(CONTENT_PAGES_KEY);

  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function onSave() {
    if (!draft.trim()) return;
    setSaving(true);
    setSaveError(null);
    try {
      await apiFetch(CONTENT_PAGES_KEY, {
        method: 'POST',
        body: JSON.stringify({ kind, body: draft, generated_by: 'ai' }),
      });
      await mutate(CONTENT_PAGES_KEY);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : 'Could not save this draft.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-sm text-muted-foreground">
            Page type
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as PageKind)}
              className="min-h-[42px] rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
            >
              {PAGE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k.replace('_', ' ')}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-1 flex-col gap-1 text-sm text-muted-foreground">
            Topic / target keyword
            <input
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. emergency pool leak repair"
              className="min-h-[42px] w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
            />
          </label>
        </div>
      </Card>

      {topic.trim() && (
        <AIStreamPanel
          key={`${kind}-${topic}`}
          path="/ai/page-generation/stream"
          body={{ kind, topic }}
          title="AI Page Builder"
          triggerLabel="Draft this page"
          onTextChange={setDraft}
        />
      )}

      {canEdit && draft.trim() && (
        <div className="flex items-center gap-3">
          <Button onClick={onSave} disabled={saving}>
            {saving ? 'Saving…' : 'Save as draft'}
          </Button>
          {saved && <span className="text-sm text-success">Saved.</span>}
          {saveError && <span className="text-sm text-destructive">{saveError}</span>}
        </div>
      )}

      <Card className="overflow-x-auto p-0">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <FilePlus size={16} className="text-muted-foreground" />
          <p className="text-sm font-semibold">Drafted pages</p>
        </div>
        {isLoading ? (
          <p className="p-4 text-sm text-muted-foreground">Loading…</p>
        ) : !pages || pages.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No pages drafted yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {pages.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{p.title || p.url || `Untitled ${p.kind.replace('_', ' ')}`}</p>
                  <p className="text-xs text-muted-foreground">
                    {p.kind.replace('_', ' ')} · {new Date(p.created_at).toLocaleDateString()}
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 font-mono text-[10px] uppercase text-muted-foreground">
                  {p.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function HistoryTab({ siteId }: { siteId: string }) {
  const { data, isLoading, error } = useApi<SeoCrawlHistoryEntry[]>(`/seo/crawl-history/${siteId}`);

  return (
    <Card className="overflow-x-auto p-0">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <ClockCounterClockwise size={16} className="text-muted-foreground" />
        <p className="text-sm font-semibold">Crawl history</p>
      </div>
      {isLoading ? (
        <p className="p-4 text-sm text-muted-foreground">Loading…</p>
      ) : error ? (
        <p className="p-4 text-sm text-destructive">Could not load crawl history.</p>
      ) : !data || data.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">No crawls yet.</p>
      ) : (
        <table className="w-full min-w-[600px] text-left text-sm">
          <thead>
            <tr className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-2 font-medium">Started</th>
              <th className="px-4 py-2 font-medium">Status</th>
              <th className="px-4 py-2 font-medium">Trigger</th>
              <th className="px-4 py-2 text-right font-medium">Pages</th>
              <th className="px-4 py-2 text-right font-medium">Health</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {data.map((c) => (
              <tr key={c.id}>
                <td className="px-4 py-3">{new Date(c.started_at).toLocaleString()}</td>
                <td className="px-4 py-3">
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[10px] uppercase ${
                      c.status === 'ok'
                        ? 'bg-success/10 text-success'
                        : c.status === 'running'
                          ? 'bg-primary/10 text-primary'
                          : 'bg-destructive/10 text-destructive'
                    }`}
                  >
                    {c.status}
                  </span>
                </td>
                <td className="px-4 py-3 text-muted-foreground">{c.trigger}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums text-muted-foreground" data-numeric>
                  {c.pages_crawled}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums" data-numeric>
                  {c.health ?? '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
