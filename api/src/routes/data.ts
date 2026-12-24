/**
 * Venturelyx :: Command Center + ScaleSEO routes.
 *
 * Every query here runs through req.db(), which means RLS scopes it to the
 * caller's org automatically. None of these statements carry an org_id filter
 * and none of them need one.
 */
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit } from '../lib/auth.js';
import { HttpError, requireProvisioned } from '../plugins/context.js';
import { moduleGate } from '../lib/moduleAccess.js';
import { slugify } from '../lib/slug.js';
import { computeGrowthScore } from '../lib/growthScore.js';

// This file mixes two modules (plus Command Center, which is never gated)
// under one router, so the module boundary is per-route here, not a
// plugin-wide hook like operate.ts/grow.ts/reviews.ts: every /seo/* route
// (reads included — moduleGate blocks GETs now, not just writes) gets
// { preHandler: SCALESEO_GATE }, and the /operate/leads|schedule|money
// reads get OPERATE_GATE. /command/* stays ungated.
const SCALESEO_GATE = { preHandler: moduleGate('scaleseo', false) };
const OPERATE_GATE = { preHandler: moduleGate('operate', false) };

// ---- ScaleSEO: competitor domain validation ------------------------------
// docs/specs/scaleseo-competitors.md §1 — manual entry only, v1. Strips a
// pasted scheme/path/www so "https://www.rival.com/" and "rival.com" land
// as the same tracked domain (and collide on the real UNIQUE constraint
// instead of silently duplicating).
function normalizeCompetitorDomain(input: string): string {
  let d = input.trim().toLowerCase();
  d = d.replace(/^https?:\/\//, '').split(/[/?#]/)[0] ?? d;
  d = d.replace(/^www\./, '').replace(/\.$/, '');
  return d;
}
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

interface CompetitorCrawlSummary {
  pages?: Array<{ url: string; title: string | null; h1: string | null; word_count: number }>;
  schema_types?: string[];
  avg_response_ms?: number | null;
  avg_page_weight_bytes?: number | null;
  viewport_pages?: number;
  pages_checked?: number;
  sitemap_page_count?: number | null;
  sitemap_is_index?: boolean | null;
  robots_blocked_links?: number;
}

interface ClientComparisonSide {
  scanned: boolean;
  scores: { technical: number | null; content: number | null; local: number | null; performance: number | null } | null;
  schema_types: string[];
  avg_response_ms: number | null;
  avg_internal_links: number | null;
  pages: Array<{ url: string; title: string | null; h1: string | null }>;
}

// competitor - client: positive means the competitor is ahead on that
// sub-score, negative means the client is. null whenever either side has
// no crawl to compare, rather than treating a missing score as a zero.
function diff(competitor: number | null, client: number | null): number | null {
  return competitor != null && client != null ? competitor - client : null;
}

// A rough but honest topic-overlap heuristic over title+h1 only (never the
// full body — this is a quick scannable signal, not the analysis; the AI
// critique below reads the raw page lists directly and does the real
// qualitative comparison). A handful of pure function words is filtered so
// two unrelated pages don't "match" purely on "the"/"with"/"your".
const TOPIC_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'this', 'that', 'your', 'our', 'are',
  'was', 'were', 'have', 'has', 'will', 'can', 'get', 'all', 'more', 'best',
  'about', 'into', 'what', 'when', 'where', 'which', 'their', 'there',
]);

function tokenize(text: string): Set<string> {
  const words = text.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [];
  return new Set(words.filter((w) => !TOPIC_STOPWORDS.has(w)));
}

function hasOverlap(a: Set<string>, b: Set<string>): boolean {
  for (const x of a) if (b.has(x)) return true;
  return false;
}

function topicGaps(
  clientPages: Array<{ url: string; title: string | null; h1: string | null }>,
  competitorPages: Array<{ url: string; title: string | null; h1: string | null }>,
): { gap: Array<{ url: string; title: string | null }>; ahead: Array<{ url: string; title: string | null }> } {
  const clientTokens = clientPages.map((p) => tokenize(`${p.title ?? ''} ${p.h1 ?? ''}`));
  const compTokens = competitorPages.map((p) => tokenize(`${p.title ?? ''} ${p.h1 ?? ''}`));

  const gap = competitorPages
    .filter((_p, i) => {
      const tokens = compTokens[i];
      return !!tokens && tokens.size > 0 && !clientTokens.some((s) => hasOverlap(s, tokens));
    })
    .slice(0, 8)
    .map((p) => ({ url: p.url, title: p.title }));

  const ahead = clientPages
    .filter((_p, i) => {
      const tokens = clientTokens[i];
      return !!tokens && tokens.size > 0 && !compTokens.some((s) => hasOverlap(s, tokens));
    })
    .slice(0, 8)
    .map((p) => ({ url: p.url, title: p.title }));

  return { gap, ahead };
}

export default async function dataRoutes(app: FastifyInstance) {
  // Command Center lives here and was never module-gated (lib/moduleAccess.ts's
  // own header says so explicitly) — this is why a pre-payment org needs its
  // own gate rather than relying on module toggles. See
  // plugins/context.ts's requireProvisioned.
  app.addHook('preHandler', requireProvisioned);

  // ---- Command Center summary -------------------------------------------
  app.get('/command/summary', async (req) => {
    req.requireRole('viewer');

    return req.db(async (q) => {
      const [
        org, money, opportunities, seo, leads, leadResponseStats, work, pipeline, reputation,
        completedJobsNoRequest, expenses, pipelineFunnel, marketTargets, gbp, salesSignals,
        appointmentStats,
      ] = await Promise.all([
        q.one<{ name: string; vertical: string | null; modules: Record<string, boolean> | null }>(
          `SELECT name, vertical, modules FROM organizations WHERE id = app.current_org()`,
        ),

        // Collected this month, and what is still outstanding.
        q.one<{ collected: string; outstanding: string; last_month: string }>(
          `SELECT
             COALESCE((SELECT sum(amount) FROM payments
                        WHERE received_at >= date_trunc('month', now())
                          AND status = 'succeeded'), 0)::text AS collected,
             COALESCE((SELECT sum(total - amount_paid) FROM invoices
                        WHERE status IN ('sent','partial','overdue')), 0)::text AS outstanding,
             COALESCE((SELECT sum(amount) FROM payments
                        WHERE received_at >= date_trunc('month', now()) - interval '1 month'
                          AND received_at <  date_trunc('month', now())
                          AND status = 'succeeded'), 0)::text AS last_month`,
        ),

        q.rows(
          `SELECT id, title, rationale, est_value_monthly::text, effort, confidence,
                  score::text, kind, module
             FROM growth_opportunities
            WHERE status = 'open'
            ORDER BY score DESC NULLS LAST, est_value_monthly DESC NULLS LAST
            LIMIT 5`,
        ),

        q.one(
          `SELECT sc.health, sc.technical, sc.content, sc.performance, sc.local_seo,
                  sc.pages, sc.broken_links, sc.critical_issues, sc.high_issues,
                  sc.computed_at, s.key AS site_key, s.url AS site_url
             FROM seo_scores sc
             JOIN seo_sites s ON s.id = sc.site_id
            WHERE s.is_primary
            ORDER BY sc.computed_at DESC
            LIMIT 1`,
        ),

        q.one<{ new_leads: number; stale: number }>(
          `SELECT
             (SELECT count(*) FROM parties
               WHERE is_lead AND deleted_at IS NULL
                 AND first_seen_at >= now() - interval '7 days')::int AS new_leads,
             (SELECT count(*) FROM parties
               WHERE is_lead AND deleted_at IS NULL AND lifecycle IN ('new','working')
                 AND (last_activity_at IS NULL OR last_activity_at < now() - interval '5 days')
             )::int AS stale`,
        ),

        // docs/specs/speed-to-lead.md's Lead response component + NBA. Both
        // windowed to the trailing 30 days, same as newLeads30d below — a
        // lead from before this feature shipped has first_response_at = NULL
        // forever (053_lead_response_tracking.sql's own "backfill nothing"),
        // so an unbounded "unresponded" count would misread every org's
        // pre-existing lead history as permanently waiting. median_minutes
        // is null (not 0) when no lead in the window has responded yet —
        // computeGrowthScore tells that apart from "every response was
        // instant" using responded_30d.
        q.one<{ median_minutes: string | null; responded_30d: number; waiting_over_15m: number }>(
          `SELECT
             (SELECT percentile_cont(0.5) WITHIN GROUP (
                ORDER BY EXTRACT(EPOCH FROM (first_response_at - first_seen_at)) / 60
              ) FROM parties
               WHERE is_lead AND deleted_at IS NULL AND first_response_at IS NOT NULL
                 AND first_seen_at >= now() - interval '30 days')::text AS median_minutes,
             (SELECT count(*) FROM parties
               WHERE is_lead AND deleted_at IS NULL AND first_response_at IS NOT NULL
                 AND first_seen_at >= now() - interval '30 days')::int AS responded_30d,
             (SELECT count(*) FROM parties
               WHERE is_lead AND deleted_at IS NULL AND first_response_at IS NULL
                 AND first_seen_at >= now() - interval '30 days'
                 AND first_seen_at < now() - interval '15 minutes')::int AS waiting_over_15m`,
        ),

        q.one<{ today_total: number; today_done: number; week: number }>(
          `SELECT
             (SELECT count(*) FROM work_orders
               WHERE scheduled_start::date = current_date)::int AS today_total,
             (SELECT count(*) FROM work_orders
               WHERE scheduled_start::date = current_date AND status = 'complete')::int AS today_done,
             (SELECT count(*) FROM work_orders
               WHERE scheduled_start >= date_trunc('week', now())
                 AND scheduled_start <  date_trunc('week', now()) + interval '7 days')::int AS week`,
        ),

        q.one<{ pipeline_value: string; open_deals: number }>(
          `SELECT COALESCE(sum(value), 0)::text AS pipeline_value, count(*)::int AS open_deals
             FROM deals WHERE status = 'open'`,
        ),

        // avg_rating/review_count feed the Reviews tile exactly as before;
        // recent_30d and replied are additive — recent_30d also feeds the
        // Growth Score's Reputation sub-score below, replied feeds both
        // that and the "N reviews without a reply" Next Best Action
        // (review_count - replied, computed client-side).
        q.one<{ avg_rating: string | null; review_count: number; recent_30d: number; replied: number }>(
          `SELECT avg(rating)::numeric(3,1)::text AS avg_rating, count(*)::int AS review_count,
                  count(*) FILTER (WHERE reviewed_at >= now() - interval '30 days')::int AS recent_30d,
                  count(*) FILTER (WHERE response_status = 'published')::int AS replied
             FROM reviews`,
        ),

        // "N completed jobs with no review request" NBA — a completed job
        // (work_order) whose customer has never once been asked (
        // parties.last_review_request_at IS NULL, 059_review_request_
        // tracking.sql). Counts jobs, not customers: two completed jobs for
        // the same never-asked customer are two real missed chances to ask,
        // not one.
        q.one<{ count: number }>(
          `SELECT count(*)::int AS count
             FROM work_orders wo
             JOIN parties p ON p.id = wo.party_id
            WHERE wo.status = 'complete' AND p.last_review_request_at IS NULL`,
        ),

        q.one<{ this_month: string }>(
          `SELECT COALESCE(sum(amount), 0)::text AS this_month
             FROM expenses WHERE incurred_on >= date_trunc('month', now())`,
        ),

        // Sales pipeline funnel — reads the exact same deals/pipelines data
        // as Operate's Pipeline board (routes/operate.ts's GET
        // /operate/pipeline), by design: moving a card there is immediately
        // reflected here, not kept in sync by two queries that happen to
        // agree. Stage keys/labels match lib/growPromote.ts's
        // DEFAULT_STAGES exactly. 'lost' is deliberately excluded from this
        // *active* pipeline view, same as before. An org with no pipeline
        // yet (never touched Operate's pipeline board, never had a Grow
        // reply) has no matching deals, so every stage is a real, honest
        // zero rather than an error.
        q.rows<{ stage: string; count: number; value: string }>(
          `SELECT stages.label AS stage,
                  count(d.id)::int AS count,
                  COALESCE(sum(d.value), 0)::text AS value
             FROM (VALUES ('New',1,'new'),('Working',2,'working'),
                          ('Qualified',3,'qualified'),('Won',4,'won'))
                    AS stages(label, ord, stage_key)
        LEFT JOIN deals d ON d.stage = stages.stage_key
                         AND d.pipeline_id = (SELECT id FROM pipelines
                                                WHERE org_id = app.current_org() AND is_default LIMIT 1)
            GROUP BY stages.label, stages.ord
            ORDER BY stages.ord`,
        ),

        // The three additive reads below feed only the Growth Score's
        // sub-scores (lib/growthScore.ts) — nothing here is shown on any
        // other tile.

        // Visibility's "coverage": what share of this org's target
        // keywords (market_targets) currently rank in the top 20.
        // current_position is a cached column on the row itself (kept in
        // sync by whatever writes seo_rankings for this keyword), so this
        // needs no join to seo_rankings.
        q.one<{ total: number; in_top20: number }>(
          `SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE current_position IS NOT NULL AND current_position <= 20)::int AS in_top20
             FROM market_targets`,
        ),

        // Visibility's "gbp": Google Business isn't wired up yet anywhere
        // in this app (integrations.ts's own header: GSC today, GBP is a
        // future provider on the same table) — this always reads false
        // for every org right now, which is the honest answer, not a
        // stand-in for missing data.
        q.one<{ connected: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM integrations WHERE provider = 'gbp' AND status = 'connected'
           ) AS connected`,
        ),

        // Sales: lead flow (30-day window, wider than the 7-day one the
        // New Leads tile uses above), pipeline conversion, and invoice
        // collections. deals/invoices totals are lifetime, not monthly —
        // "is this business converting and getting paid," not a trend.
        q.one<{
          new_leads_30d: number; deals_total: number; deals_won: number;
          invoiced: string; paid: string;
        }>(
          `SELECT
             (SELECT count(*) FROM parties
               WHERE is_lead AND deleted_at IS NULL
                 AND first_seen_at >= now() - interval '30 days')::int AS new_leads_30d,
             (SELECT count(*) FROM deals)::int AS deals_total,
             (SELECT count(*) FROM deals WHERE status = 'won')::int AS deals_won,
             (SELECT COALESCE(sum(total), 0) FROM invoices)::text AS invoiced,
             (SELECT COALESCE(sum(amount_paid), 0) FROM invoices)::text AS paid`,
        ),

        // Show rate (Growth Score) + the no-shows Next Best Action below —
        // same "trailing N days, resolved appointments only" rule as the
        // growthScore.ts comment on showedOrNoShow90d explains.
        q.one<{ showed_90d: number; resolved_90d: number; no_shows_7d: number }>(
          `SELECT
             count(*) FILTER (WHERE status = 'showed'
               AND starts_at >= now() - interval '90 days')::int AS showed_90d,
             count(*) FILTER (WHERE status IN ('showed','no_show')
               AND starts_at >= now() - interval '90 days')::int AS resolved_90d,
             count(*) FILTER (WHERE status = 'no_show'
               AND starts_at >= now() - interval '7 days')::int AS no_shows_7d
             FROM appointments`,
        ),
      ]);

      const growthScore = computeGrowthScore({
        modules: org?.modules ?? null,
        seoHealth: seo?.health != null ? Number(seo.health) : null,
        marketTargetsTotal: marketTargets?.total ?? 0,
        marketTargetsInTop20: marketTargets?.in_top20 ?? 0,
        gbpConnected: gbp?.connected ?? false,
        reviewCount: reputation?.review_count ?? 0,
        avgRating: reputation?.avg_rating != null ? Number(reputation.avg_rating) : null,
        reviewsLast30d: reputation?.recent_30d ?? 0,
        repliedCount: reputation?.replied ?? 0,
        thisMonthRevenue: Number(money?.collected ?? 0),
        lastMonthRevenue: Number(money?.last_month ?? 0),
        newLeads30d: salesSignals?.new_leads_30d ?? 0,
        dealsTotal: salesSignals?.deals_total ?? 0,
        dealsWon: salesSignals?.deals_won ?? 0,
        invoicedTotal: Number(salesSignals?.invoiced ?? 0),
        invoicedPaid: Number(salesSignals?.paid ?? 0),
        medianResponseMinutes: leadResponseStats?.median_minutes != null
          ? Number(leadResponseStats.median_minutes) : null,
        leadsRespondedIn30d: leadResponseStats?.responded_30d ?? 0,
        leadsWaitingOver15m: leadResponseStats?.waiting_over_15m ?? 0,
        showedOrNoShow90d: appointmentStats?.resolved_90d ?? 0,
        showed90d: appointmentStats?.showed_90d ?? 0,
      });

      // Revenue by acquisition channel — the claim no single-purpose tool can make.
      const channels = await q.rows<{ channel: string; amount: string }>(
        `SELECT COALESCE(t.channel, 'direct') AS channel,
                sum(p.amount)::text AS amount
           FROM payments p
           JOIN parties  pa ON pa.id = p.party_id
      LEFT JOIN attribution_touches t ON t.id = pa.first_touch_id
          WHERE p.received_at >= date_trunc('month', now())
            AND p.status = 'succeeded'
          GROUP BY 1
          ORDER BY sum(p.amount) DESC`,
      );

      return {
        org, money, channels, opportunities, seo, leads, work, pipeline, reputation, expenses, pipelineFunnel,
        growthScore,
        leadResponse: {
          medianMinutes: leadResponseStats?.median_minutes != null ? Number(leadResponseStats.median_minutes) : null,
          leadsWaitingOver15m: leadResponseStats?.waiting_over_15m ?? 0,
        },
        // "Ask for a review" Next Best Actions, built client-side like
        // leadResponse's own two — reviews.unreplied is review_count -
        // replied, computed in the UI rather than a third raw number here.
        reviewOps: { completedJobsNoRequest: completedJobsNoRequest?.count ?? 0 },
        // "N no-shows this week — follow up" Next Best Action, same
        // client-side-built pattern as reviewOps/leadResponse above.
        appointmentOps: { noShows7d: appointmentStats?.no_shows_7d ?? 0 },
      };
    });
  });

  // ---- Command Center: revenue trend --------------------------------------
  // Real months from payments, not sampled/hardcoded — an org with zero
  // succeeded payments (true for every org today) gets six real $0 months,
  // not fabricated numbers.
  app.get('/command/revenue-trend', async (req) => {
    req.requireRole('viewer');
    return req.db((q) =>
      q.rows<{ month: string; month_key: string; amount: string }>(
        `SELECT to_char(gs, 'Mon') AS month,
                to_char(gs, 'YYYY-MM') AS month_key,
                COALESCE((
                  SELECT sum(amount) FROM payments
                   WHERE status = 'succeeded'
                     AND date_trunc('month', received_at) = gs
                ), 0)::text AS amount
           FROM generate_series(
                  date_trunc('month', now()) - interval '5 months',
                  date_trunc('month', now()),
                  interval '1 month'
                ) AS gs
          ORDER BY gs`,
      ),
    );
  });

  // ---- open signals (the "worth doing" list) ----------------------------
  app.get('/command/signals', async (req) => {
    req.requireRole('viewer');
    return req.db((q) =>
      q.rows(
        `SELECT id, module, signal_type, severity, summary, detail, detected_at
           FROM signals
          WHERE resolved_at IS NULL
          ORDER BY severity, detected_at DESC
          LIMIT 50`,
      ),
    );
  });

  // ---- ScaleSEO: sites --------------------------------------------------
  app.get('/seo/sites', SCALESEO_GATE, async (req) => {
    req.requireRole('viewer');
    return req.db((q) =>
      q.rows(
        `SELECT s.id, s.key, s.name, s.url, s.enabled, s.render, s.max_pages,
                s.environment, s.is_primary, s.in_health_score,
                s.last_crawl_at, s.next_crawl_at, s.crawl_schedule,
                sc.health, sc.pages, sc.critical_issues, sc.high_issues,
                (SELECT count(*)::int FROM seo_crawls WHERE site_id = s.id) AS crawl_count,
                (SELECT count(*)::int FROM seo_pages p
                   JOIN seo_crawls c ON c.id = p.crawl_id
                  WHERE c.site_id = s.id) AS page_count,
                (SELECT count(*)::int FROM seo_issues i
                   JOIN seo_crawls c ON c.id = i.crawl_id
                  WHERE c.site_id = s.id) AS issue_count,
                j.state AS crawl_job_state, j.last_error AS crawl_job_error
           FROM seo_sites s
      LEFT JOIN LATERAL (
             SELECT * FROM seo_scores WHERE site_id = s.id
              ORDER BY computed_at DESC LIMIT 1
           ) sc ON true
      -- The crawler only writes seo_crawls once a crawl FINISHES, so
      -- queued / running / failed live on job_queue alone. Every enqueue
      -- site (data.ts, auth.ts, growthScans.ts) uses this same dedupe_key.
      LEFT JOIN LATERAL (
             SELECT state, last_error FROM job_queue
              WHERE kind = 'seo.crawl' AND dedupe_key = 'seo.crawl:' || s.id::text
              ORDER BY created_at DESC LIMIT 1
           ) j ON true
          ORDER BY s.is_primary DESC, s.name`,
      ),
    );
  });

  // ---- ScaleSEO: single site config (crawler settings, not health) ------
  app.get('/seo/sites/:siteId', SCALESEO_GATE, async (req) => {
    req.requireRole('viewer');
    const { siteId } = z.object({ siteId: z.string().uuid() }).parse(req.params);
    return req.db(async (q) => {
      const site = await q.one(
        `SELECT id, key, name, url, enabled, render, max_pages, concurrency,
                delay_ms, timeout_s, respect_robots, crawl_schedule,
                environment, is_primary, in_health_score
           FROM seo_sites WHERE id = $1`,
        [siteId],
      );
      if (!site) throw new HttpError(404, 'Site not found', 'not_found');
      return site;
    });
  });

  // ---- ScaleSEO: create a site --------------------------------------------
  // Mirrors the onboarding INSERT in routes/auth.ts (key = slugify(hostname),
  // immediately queue a crawl) — this is the same action for an org that
  // already finished onboarding and needs a second site (a new location, a
  // staging rebuild, etc).
  const seoSiteCreateInput = z.object({
    url: z.string().trim().url(),
    name: z.string().trim().min(1).max(200),
    environment: z.enum(['production', 'staging', 'development']).default('production'),
    is_primary: z.boolean().default(false),
    render: z.boolean().default(false),
    in_health_score: z.boolean().default(true),
  });

  app.post('/seo/sites', SCALESEO_GATE, async (req, reply) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const body = seoSiteCreateInput.parse(req.body);

    let host: string;
    try { host = new URL(body.url).hostname.replace(/^www\./, ''); }
    catch { host = body.url; }
    const baseKey = slugify(host) || slugify(body.name) || 'site';

    return req.db(async (q) => {
      if (body.is_primary) {
        await q.exec(`UPDATE seo_sites SET is_primary = false WHERE org_id = app.current_org() AND is_primary`);
      }

      let site: { id: string } | null = null;
      let key = baseKey;
      // seo_sites_org_id_key_key (org_id, key) is unique — a second site on
      // the same hostname (e.g. a staging subdomain sharing the apex) is a
      // real scenario, not a bug, so retry once with a short random suffix
      // rather than reject the request.
      for (let attempt = 0; attempt < 2 && !site; attempt++) {
        try {
          site = await q.one<{ id: string }>(
            `INSERT INTO seo_sites (org_id, key, name, url, environment, is_primary, render, in_health_score)
             VALUES (app.current_org(), $1, $2, $3, $4, $5, $6, $7)
             RETURNING id`,
            [key, body.name, body.url, body.environment, body.is_primary, body.render, body.in_health_score],
          );
        } catch (err) {
          const constraint = (err as { constraint?: string }).constraint;
          if (attempt === 0 && constraint === 'seo_sites_org_id_key_key') {
            key = `${baseKey}-${randomBytes(2).toString('hex')}`;
            continue;
          }
          throw err;
        }
      }
      if (!site) throw new HttpError(500, 'Could not create this site', 'internal_error');

      const job = await q.one<{ id: number }>(
        `INSERT INTO job_queue (org_id, kind, payload, dedupe_key, priority)
         VALUES (app.current_org(), 'seo.crawl',
                 jsonb_build_object('site_id', $1::text, 'trigger', 'manual'),
                 'seo.crawl:' || $1::text, 50)
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [site.id],
      );

      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'seo.site.create',
        entityType: 'seo_sites', entityId: site.id, ip: req.ip, diff: body,
      });

      reply.status(201);
      return { id: site.id, crawlQueued: !!job };
    });
  });

  // ---- ScaleSEO: edit a site ---------------------------------------------
  // `render` decides whether workers/seo/crawler.py fetches this site with a
  // headless browser (client-rendered SPAs) or plain HTTP (static sites) —
  // previously only settable by re-running scripts/seed_sites.py by hand
  // (see nppools.com, which migrated to a client-rendered platform after
  // being seeded static). `in_health_score` excludes a work-in-progress
  // rebuild from the brand's headline score without hiding it. Admin-gated
  // like other technical/ops toggles (PATCH /orgs/current, PUT
  // /service-area), not a day-to-day edit.
  const seoSiteUpdateInput = z.object({
    url: z.string().trim().url().optional(),
    name: z.string().trim().min(1).max(200).optional(),
    environment: z.enum(['production', 'staging', 'development']).optional(),
    is_primary: z.boolean().optional(),
    render: z.boolean().optional(),
    in_health_score: z.boolean().optional(),
  });

  app.patch('/seo/sites/:siteId', SCALESEO_GATE, async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const { siteId } = z.object({ siteId: z.string().uuid() }).parse(req.params);
    const body = seoSiteUpdateInput.parse(req.body);

    return req.db(async (q) => {
      if (body.is_primary) {
        await q.exec(
          `UPDATE seo_sites SET is_primary = false WHERE org_id = app.current_org() AND is_primary AND id != $1`,
          [siteId],
        );
      } else if (body.is_primary === false) {
        // Unsetting the current primary must not leave the org with none —
        // promote the next-oldest other site so exactly one stays primary.
        await q.exec(
          `UPDATE seo_sites SET is_primary = true
             WHERE id = (SELECT id FROM seo_sites
                          WHERE org_id = app.current_org() AND id != $1
                          ORDER BY created_at LIMIT 1)
               AND NOT EXISTS (
                 SELECT 1 FROM seo_sites WHERE org_id = app.current_org() AND is_primary AND id != $1
               )`,
          [siteId],
        );
      }
      const site = await q.one(
        `UPDATE seo_sites SET
                url = COALESCE($1, url),
                name = COALESCE($2, name),
                environment = COALESCE($3, environment),
                is_primary = COALESCE($4, is_primary),
                render = COALESCE($5, render),
                in_health_score = COALESCE($6, in_health_score)
          WHERE id = $7
         RETURNING id, key, name, url, enabled, render, max_pages, concurrency,
                   delay_ms, timeout_s, respect_robots, crawl_schedule,
                   environment, is_primary, in_health_score`,
        [body.url ?? null, body.name ?? null, body.environment ?? null, body.is_primary ?? null,
         body.render ?? null, body.in_health_score ?? null, siteId],
      );
      if (!site) throw new HttpError(404, 'Site not found', 'not_found');
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'seo.site.update',
        entityType: 'seo_sites', entityId: siteId, ip: req.ip, diff: body,
      });
      return site;
    });
  });

  // ---- ScaleSEO: delete a site --------------------------------------------
  // Every child table (seo_crawls, seo_pages, seo_issues, seo_keywords,
  // seo_scores, seo_links, seo_competitors, seo_ga4_daily, seo_gsc_daily,
  // seo_local_visibility) has ON DELETE CASCADE on site_id — the DB does the
  // actual cleanup; this route's own job is confirming to the caller what
  // that cascade is about to take, which the frontend shows before the user
  // ever gets here.
  app.delete('/seo/sites/:siteId', SCALESEO_GATE, async (req, reply) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const { siteId } = z.object({ siteId: z.string().uuid() }).parse(req.params);

    await req.db(async (q) => {
      const site = await q.one<{ id: string; name: string; is_primary: boolean }>(
        `SELECT id, name, is_primary FROM seo_sites WHERE id = $1`, [siteId],
      );
      if (!site) throw new HttpError(404, 'Site not found', 'not_found');
      await q.exec(`DELETE FROM seo_sites WHERE id = $1`, [siteId]);
      if (site.is_primary) {
        // Deleting the primary site must not leave the org with none —
        // promote whichever site is left (deterministic: oldest first) so
        // every org with at least one site always has exactly one primary.
        await q.exec(
          `UPDATE seo_sites SET is_primary = true
             WHERE id = (SELECT id FROM seo_sites WHERE org_id = app.current_org() ORDER BY created_at LIMIT 1)`,
        );
      }
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'seo.site.delete',
        entityType: 'seo_sites', entityId: siteId, ip: req.ip, diff: { name: site.name },
      });
    });
    reply.status(204);
  });

  // ---- ScaleSEO: health detail -----------------------------------------
  app.get('/seo/health/:siteId', SCALESEO_GATE, async (req) => {
    req.requireRole('viewer');
    const { siteId } = z.object({ siteId: z.string().uuid() }).parse(req.params);

    return req.db(async (q) => {
      const score = await q.one(
        `SELECT sc.*, c.started_at, c.pages_crawled, c.status AS crawl_status
           FROM seo_scores sc
           JOIN seo_crawls c ON c.id = sc.crawl_id
          WHERE sc.site_id = $1
          ORDER BY sc.computed_at DESC LIMIT 1`,
        [siteId],
      );

      // Grouped by issue code: one thing to do, not one row per URL.
      const issues = await q.rows(
        `SELECT i.code, i.severity, i.auto_fixable, count(*)::int AS pages,
                (array_agg(i.url ORDER BY i.url))[1:3] AS examples,
                (array_agg(i.detail ORDER BY i.url))[1] AS example_detail
           FROM seo_issues i
          WHERE i.crawl_id = (SELECT crawl_id FROM seo_scores
                               WHERE site_id = $1 ORDER BY computed_at DESC LIMIT 1)
          GROUP BY i.code, i.severity, i.auto_fixable
          ORDER BY CASE i.severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2
                                   WHEN 'medium' THEN 3 ELSE 4 END, count(*) DESC`,
        [siteId],
      );

      const trend = await q.rows(
        `SELECT health, computed_at FROM seo_scores
          WHERE site_id = $1 ORDER BY computed_at DESC LIMIT 12`,
        [siteId],
      );

      return { score, issues, trend };
    });
  });

  // ---- ScaleSEO: pages --------------------------------------------------
  app.get('/seo/pages/:siteId', SCALESEO_GATE, async (req) => {
    req.requireRole('viewer');
    const { siteId } = z.object({ siteId: z.string().uuid() }).parse(req.params);

    return req.db((q) =>
      q.rows(
        `SELECT url, status_code, title, title_len, meta_desc_len, h1_count,
                word_count, images_total, images_no_alt, response_ms, indexable,
                schema_types
           FROM seo_pages
          WHERE crawl_id = (SELECT id FROM seo_crawls WHERE site_id = $1
                             AND status = 'ok' ORDER BY started_at DESC LIMIT 1)
          ORDER BY url`,
        [siteId],
      ),
    );
  });

  // ---- ScaleSEO: local rankings ----------------------------------------
  app.get('/seo/rankings', SCALESEO_GATE, async (req) => {
    req.requireRole('viewer');
    return req.db((q) =>
      q.rows(
        `SELECT phrase, location_name, position, previous, movement, checked_on
           FROM seo_rank_current
          ORDER BY position NULLS LAST, phrase`,
      ),
    );
  });

  // ---- ScaleSEO: queue a crawl -----------------------------------------
  app.post('/seo/crawl/:siteId', SCALESEO_GATE, async (req) => {
    req.requireRole('manager');
    const { siteId } = z.object({ siteId: z.string().uuid() }).parse(req.params);

    return req.db(async (q) => {
      const site = await q.one<{ id: string; key: string }>(
        `SELECT id, key FROM seo_sites WHERE id = $1 AND enabled`, [siteId],
      );
      if (!site) return { queued: false, reason: 'Site not found or not enabled' };

      const job = await q.one<{ id: number }>(
        `INSERT INTO job_queue (org_id, kind, payload, dedupe_key, priority)
         VALUES (app.current_org(), 'seo.crawl',
                 jsonb_build_object('site_id', $1::text, 'trigger', 'manual'),
                 'seo.crawl:' || $1::text, 50)
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [siteId],
      );

      return job
        ? { queued: true, jobId: job.id }
        : { queued: false, reason: 'A check is already running for this site' };
    });
  });

  // ---- ScaleSEO: keywords -------------------------------------------------
  // All tracked keywords for the site, not just seo_rank_current's ranked
  // subset — a keyword can be tracked before it's ever been checked, and
  // that's a real state ("—" for position), not one to hide.
  app.get('/seo/keywords/:siteId', SCALESEO_GATE, async (req) => {
    req.requireRole('viewer');
    const { siteId } = z.object({ siteId: z.string().uuid() }).parse(req.params);
    return req.db((q) =>
      q.rows(
        `SELECT k.id, k.phrase, k.search_volume, k.difficulty, k.intent, k.is_branded,
                k.est_value_monthly::text, r.position, r.checked_on
           FROM seo_keywords k
      LEFT JOIN LATERAL (
                  SELECT position, checked_on FROM seo_rankings
                   WHERE keyword_id = k.id AND engine = 'google'
                   ORDER BY checked_on DESC LIMIT 1
                ) r ON true
          WHERE k.site_id = $1 AND k.is_tracked
          ORDER BY k.est_value_monthly DESC NULLS LAST, k.phrase`,
        [siteId],
      ),
    );
  });

  // ---- ScaleSEO: coverage gaps ----------------------------------------------
  // catalog_items x locations, crossed into market_targets whenever either
  // side changes (see lib/marketTargets.ts). "Covered" isn't guessed here —
  // workers/seo/coverage.py sets market_targets.status = 'published' after
  // each crawl, and only when a crawled page's URL or title actually
  // contains both the service name and the location name. A gap is anything
  // still short of that (or, defensively, a combination that predates the
  // crossing and has no row at all), ranked by how many other services are
  // missing in the same area — a location missing several services is the
  // more urgent pattern to act on, which is also how the top gaps get
  // chosen for the signals workers/seo/coverage.py writes.
  app.get('/seo/coverage-gaps', SCALESEO_GATE, async (req) => {
    req.requireRole('viewer');
    return req.db((q) =>
      q.rows(
        `SELECT catalog_item_id, service_name, location_id, location_name,
                market_target_id, status,
                count(*) OVER (PARTITION BY location_id)::int AS uncovered_in_location
           FROM (
                SELECT ci.id AS catalog_item_id, ci.name AS service_name,
                       l.id AS location_id, l.name AS location_name,
                       mt.id AS market_target_id, mt.status
                  FROM catalog_items ci
                  JOIN locations l ON l.org_id = ci.org_id AND l.is_active
             LEFT JOIN market_targets mt ON mt.catalog_item_id = ci.id AND mt.location_id = l.id
                 WHERE ci.is_active AND ci.kind = 'service'
                   AND (mt.id IS NULL OR (mt.is_served AND mt.status <> 'published'))
              ) gaps
          ORDER BY uncovered_in_location DESC, location_name, service_name`,
      ),
    );
  });

  // ---- ScaleSEO: Google Search Console queries ------------------------------
  // Real query-level performance, straight from seo_gsc_daily (daily.sync
  // populates it once Google Search Console is connected — see
  // routes/integrations.ts). No GSC connection means no data to show, and
  // this deliberately returns an empty/disconnected shape rather than
  // anything resembling ranking numbers — the frontend's job is to show a
  // connect prompt, never to fill the gap with plausible-looking numbers.
  app.get('/seo/gsc-queries/:siteId', SCALESEO_GATE, async (req) => {
    req.requireRole('viewer');
    const { siteId } = z.object({ siteId: z.string().uuid() }).parse(req.params);
    const { sort } = z.object({ sort: z.enum(['impressions', 'position']).default('impressions') })
      .parse(req.query);

    return req.db(async (q) => {
      const integration = await q.one<{ status: string }>(
        `SELECT status FROM integrations
          WHERE org_id = app.current_org() AND provider = 'google_search_console'`,
      );
      // Surfaced separately from `connected` so the UI can tell "never
      // connected" apart from "was connected, Google revoked the grant" —
      // both collapse to connected: false, but only the second one should
      // read as "reconnect," not "connect".
      const status = integration?.status ?? 'disconnected';
      if (status !== 'connected') {
        return { connected: false, status, rows: [] };
      }

      const order = sort === 'position' ? 'position ASC NULLS LAST' : 'impressions DESC';
      const rows = await q.rows(
        `SELECT query, page, sum(clicks)::int AS clicks, sum(impressions)::int AS impressions,
                CASE WHEN sum(impressions) > 0
                     THEN round(sum(clicks)::numeric / sum(impressions), 4) ELSE NULL END AS ctr,
                round(avg(position), 1) AS position
           FROM seo_gsc_daily
          WHERE site_id = $1 AND date >= current_date - 28 AND query <> ''
          GROUP BY query, page
          ORDER BY ${order}
          LIMIT 200`,
        [siteId],
      );
      return { connected: true, status, rows };
    });
  });

  // ---- ScaleSEO: AI & local search visibility -------------------------------
  // Two different things, both surfaced here:
  //   - schemaIssues / qaScore: the per-crawl visibility audit (schema
  //     presence, NAP consistency, Q&A structure) — real, computed from the
  //     site's own HTML every crawl (workers/seo/scoring.py).
  //   - answerChecks: a SAMPLE of what a configured LLM said when asked a
  //     real local-search query, from ai_answer_checks (populated weekly by
  //     api/src/worker/aiVisibilityCheck.ts, never per-crawl). This is never
  //     a ranking or a guarantee of placement — the UI must say so wherever
  //     this is rendered. An empty array means no check has run yet, not
  //     "not mentioned anywhere."
  app.get('/seo/ai-visibility/:siteId', SCALESEO_GATE, async (req) => {
    req.requireRole('viewer');
    const { siteId } = z.object({ siteId: z.string().uuid() }).parse(req.params);

    return req.db(async (q) => {
      const trend = await q.rows(
        `SELECT ai_visibility, computed_at FROM seo_scores
          WHERE site_id = $1 ORDER BY computed_at DESC LIMIT 12`,
        [siteId],
      );

      const answerChecks = await q.rows(
        `SELECT query, provider, model, mentioned, position, competitors, checked_at
           FROM ai_answer_checks
          WHERE site_id = $1
          ORDER BY checked_at DESC, query
          LIMIT 50`,
        [siteId],
      );

      const lastChecked = answerChecks[0]?.checked_at ?? null;

      return { trend, answerChecks, lastChecked };
    });
  });

  // ---- ScaleSEO: competitors -----------------------------------------------
  app.get('/seo/competitors/:siteId', SCALESEO_GATE, async (req) => {
    req.requireRole('viewer');
    const { siteId } = z.object({ siteId: z.string().uuid() }).parse(req.params);
    return req.db((q) =>
      q.rows(
        `SELECT c.id, c.name, c.domain, c.discovered,
                avg(cr.position)::numeric(5,1)::text AS avg_position,
                count(cr.id)::int AS tracked_keywords
           FROM seo_competitors c
      LEFT JOIN seo_competitor_rankings cr ON cr.competitor_id = c.id
                 AND cr.checked_on = (SELECT max(checked_on) FROM seo_competitor_rankings
                                       WHERE competitor_id = c.id)
          WHERE c.site_id = $1 AND c.is_tracked
          GROUP BY c.id, c.name, c.domain, c.discovered
          ORDER BY avg_position ASC NULLS LAST, c.name`,
        [siteId],
      ),
    );
  });

  // ---- ScaleSEO: add a tracked competitor (manual entry, max 3/site) -------
  app.post('/seo/competitors/:siteId', SCALESEO_GATE, async (req, reply) => {
    req.requireRole('manager');
    const sess = req.requireAuth();
    const { siteId } = z.object({ siteId: z.string().uuid() }).parse(req.params);
    const body = z.object({
      name: z.string().trim().min(1).max(200),
      domain: z.string().trim().min(1).max(253),
    }).parse(req.body);

    const domain = normalizeCompetitorDomain(body.domain);
    if (!DOMAIN_RE.test(domain)) {
      throw new HttpError(400, "That doesn't look like a real domain, e.g. competitor.com", 'invalid_domain');
    }

    return req.db(async (q) => {
      const site = await q.one<{ id: string; url: string }>(`SELECT id, url FROM seo_sites WHERE id = $1`, [siteId]);
      if (!site) throw new HttpError(404, 'Site not found', 'not_found');
      if (domain === hostnameOf(site.url)) {
        throw new HttpError(400, "That's this site's own domain, not a competitor's", 'own_domain');
      }

      const limit = await q.one<{ count: number }>(
        `SELECT count(*)::int AS count FROM seo_competitors WHERE site_id = $1 AND is_tracked`, [siteId],
      );
      if ((limit?.count ?? 0) >= 3) {
        throw new HttpError(400, 'Up to 3 competitors per site — remove one before adding another', 'limit_reached');
      }

      let competitor: { id: string } | null;
      try {
        competitor = await q.one<{ id: string }>(
          `INSERT INTO seo_competitors (org_id, site_id, name, domain, is_tracked, discovered)
           VALUES (app.current_org(), $1, $2, $3, true, false)
           RETURNING id`,
          [siteId, body.name, domain],
        );
      } catch (err) {
        if ((err as { constraint?: string }).constraint === 'seo_competitors_org_id_site_id_domain_key') {
          throw new HttpError(409, 'Already tracking this domain for this site', 'duplicate');
        }
        throw err;
      }
      if (!competitor) throw new HttpError(500, 'Could not add this competitor', 'internal_error');

      // Same job_queue + dedupe_key pattern as /seo/crawl/:siteId — the
      // worker-side cap/dedupe behavior (SKIP LOCKED, ON CONFLICT DO
      // NOTHING) is identical, just a different job kind and a different
      // table on the other end of the FK.
      const job = await q.one<{ id: number }>(
        `INSERT INTO job_queue (org_id, kind, payload, dedupe_key, priority)
         VALUES (app.current_org(), 'seo.competitor_crawl',
                 jsonb_build_object('competitor_id', $1::text, 'trigger', 'add'),
                 'seo.competitor_crawl:' || $1::text, 60)
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [competitor.id],
      );

      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'seo.competitor.create',
        entityType: 'seo_competitors', entityId: competitor.id, ip: req.ip, diff: { name: body.name, domain },
      });

      reply.status(201);
      return { id: competitor.id, crawlQueued: !!job };
    });
  });

  // ---- ScaleSEO: remove a tracked competitor --------------------------------
  app.delete('/seo/competitors/:competitorId', SCALESEO_GATE, async (req, reply) => {
    req.requireRole('manager');
    const sess = req.requireAuth();
    const { competitorId } = z.object({ competitorId: z.string().uuid() }).parse(req.params);

    await req.db(async (q) => {
      const competitor = await q.one<{ id: string; name: string }>(
        `SELECT id, name FROM seo_competitors WHERE id = $1`, [competitorId],
      );
      if (!competitor) throw new HttpError(404, 'Competitor not found', 'not_found');
      // Cascades seo_competitor_crawls and seo_competitor_rankings — both
      // FK ON DELETE CASCADE to seo_competitors (037/003).
      await q.exec(`DELETE FROM seo_competitors WHERE id = $1`, [competitorId]);
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'seo.competitor.delete',
        entityType: 'seo_competitors', entityId: competitorId, ip: req.ip, diff: { name: competitor.name },
      });
    });
    reply.status(204);
  });

  // ---- ScaleSEO: manual "Re-scan" ------------------------------------------
  app.post('/seo/competitors/:competitorId/rescan', SCALESEO_GATE, async (req) => {
    req.requireRole('manager');
    const { competitorId } = z.object({ competitorId: z.string().uuid() }).parse(req.params);

    return req.db(async (q) => {
      const competitor = await q.one<{ id: string }>(
        `SELECT id FROM seo_competitors WHERE id = $1 AND is_tracked`, [competitorId],
      );
      if (!competitor) return { queued: false, reason: 'Competitor not found or not tracked' };

      const job = await q.one<{ id: number }>(
        `INSERT INTO job_queue (org_id, kind, payload, dedupe_key, priority)
         VALUES (app.current_org(), 'seo.competitor_crawl',
                 jsonb_build_object('competitor_id', $1::text, 'trigger', 'manual'),
                 'seo.competitor_crawl:' || $1::text, 60)
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [competitorId],
      );
      return job
        ? { queued: true, jobId: job.id }
        : { queued: false, reason: 'A check is already running for this competitor' };
    });
  });

  // ---- ScaleSEO: competitor comparison view --------------------------------
  // Everything needed to render the side-by-side comparison in one call:
  // the client's own latest crawl (re-derived from seo_pages/seo_scores —
  // no new column on either, so owned-site persist() stays untouched),
  // each tracked competitor's latest seo_competitor_crawls row, and the
  // gap computation itself (diff() for sub-scores, topicGaps()/schema sets
  // for content/technical — both directions, per the spec).
  app.get('/seo/competitors/:siteId/comparison', SCALESEO_GATE, async (req) => {
    req.requireRole('viewer');
    const { siteId } = z.object({ siteId: z.string().uuid() }).parse(req.params);

    return req.db(async (q) => {
      const latest = await q.one<{ crawl_id: number }>(
        `SELECT crawl_id FROM seo_scores WHERE site_id = $1 ORDER BY computed_at DESC LIMIT 1`,
        [siteId],
      );

      let client: ClientComparisonSide = {
        scanned: false, scores: null, schema_types: [],
        avg_response_ms: null, avg_internal_links: null, pages: [],
      };

      if (latest) {
        const score = await q.one<{
          technical: number | null; content: number | null;
          ai_visibility: number | null; performance: number | null;
        }>(
          `SELECT technical, content, ai_visibility, performance FROM seo_scores WHERE crawl_id = $1`,
          [latest.crawl_id],
        );
        const pages = await q.rows<{
          url: string; title: string | null; h1: string | null;
          response_ms: number | null; links_out_int: number | null; schema_types: string[] | null;
        }>(
          `SELECT url, title, h1, response_ms, links_out_int, schema_types
             FROM seo_pages WHERE crawl_id = $1 AND status_code = 200`,
          [latest.crawl_id],
        );

        const schemaSet = new Set<string>();
        let respSum = 0, respN = 0, linkSum = 0, linkN = 0;
        for (const p of pages) {
          for (const t of p.schema_types ?? []) schemaSet.add(t);
          if (p.response_ms != null) { respSum += p.response_ms; respN++; }
          if (p.links_out_int != null) { linkSum += p.links_out_int; linkN++; }
        }

        client = {
          scanned: true,
          scores: {
            technical: score?.technical ?? null, content: score?.content ?? null,
            local: score?.ai_visibility ?? null, performance: score?.performance ?? null,
          },
          schema_types: [...schemaSet].sort(),
          avg_response_ms: respN ? Math.round(respSum / respN) : null,
          avg_internal_links: linkN ? Math.round((linkSum / linkN) * 10) / 10 : null,
          pages: pages.slice(0, 25).map((p) => ({ url: p.url, title: p.title, h1: p.h1 })),
        };
      }

      const tracked = await q.rows<{ id: string; name: string; domain: string }>(
        `SELECT id, name, domain FROM seo_competitors WHERE site_id = $1 AND is_tracked ORDER BY name`,
        [siteId],
      );

      const competitors = [];
      for (const c of tracked) {
        const pending = await q.one<{ state: string }>(
          `SELECT state FROM job_queue WHERE dedupe_key = $1 AND state IN ('queued','running')
            ORDER BY id DESC LIMIT 1`,
          [`seo.competitor_crawl:${c.id}`],
        );
        const crawl = await q.one<{
          status: string; error: string | null; crawled_at: string; pages_crawled: number;
          technical: number | null; content: number | null; local: number | null; performance: number | null;
          summary: CompetitorCrawlSummary | null;
        }>(
          `SELECT status, error, crawled_at, pages_crawled, technical, content, local, performance, summary
             FROM seo_competitor_crawls WHERE competitor_id = $1 ORDER BY crawled_at DESC LIMIT 1`,
          [c.id],
        );

        const status = pending ? pending.state : (crawl ? crawl.status : 'none');
        const isOk = crawl?.status === 'ok';

        let gaps: Record<'technical' | 'content' | 'local' | 'performance', number | null> | null = null;
        let schemaGap: string[] = [], schemaAhead: string[] = [];
        let contentGap: Array<{ url: string; title: string | null }> = [];
        let contentAhead: Array<{ url: string; title: string | null }> = [];

        if (isOk && client.scanned && client.scores) {
          gaps = {
            technical: diff(crawl!.technical, client.scores.technical),
            content: diff(crawl!.content, client.scores.content),
            local: diff(crawl!.local, client.scores.local),
            performance: diff(crawl!.performance, client.scores.performance),
          };
          const compSchema = new Set(crawl!.summary?.schema_types ?? []);
          const clientSchema = new Set(client.schema_types);
          schemaGap = [...compSchema].filter((t) => !clientSchema.has(t)).sort();
          schemaAhead = [...clientSchema].filter((t) => !compSchema.has(t)).sort();

          const topics = topicGaps(client.pages, crawl!.summary?.pages ?? []);
          contentGap = topics.gap;
          contentAhead = topics.ahead;
        }

        competitors.push({
          id: c.id, name: c.name, domain: c.domain, status,
          crawled_at: crawl?.crawled_at ?? null, error: crawl?.error ?? null,
          pages_crawled: crawl?.pages_crawled ?? 0,
          scores: isOk ? { technical: crawl!.technical, content: crawl!.content, local: crawl!.local, performance: crawl!.performance } : null,
          gaps,
          schema_gap: schemaGap, schema_ahead: schemaAhead,
          content_gap: contentGap, content_ahead: contentAhead,
          avg_response_ms: crawl?.summary?.avg_response_ms ?? null,
          mobile_viewport: crawl?.summary
            ? { pages_with: crawl.summary.viewport_pages ?? 0, pages_checked: crawl.summary.pages_checked ?? 0 }
            : null,
          sitemap_page_count: crawl?.summary?.sitemap_page_count ?? null,
          sitemap_is_index: crawl?.summary?.sitemap_is_index ?? null,
        });
      }

      return { client, competitors };
    });
  });

  // ---- ScaleSEO: crawl history ----------------------------------------------
  app.get('/seo/crawl-history/:siteId', SCALESEO_GATE, async (req) => {
    req.requireRole('viewer');
    const { siteId } = z.object({ siteId: z.string().uuid() }).parse(req.params);
    return req.db((q) =>
      q.rows(
        `SELECT c.id, c.started_at, c.finished_at, c.status, c.pages_crawled,
                c.trigger, c.error, sc.health
           FROM seo_crawls c
      LEFT JOIN seo_scores sc ON sc.crawl_id = c.id
          WHERE c.site_id = $1
          ORDER BY c.started_at DESC
          LIMIT 50`,
        [siteId],
      ),
    );
  });

  // ---- ScaleSEO: AI-drafted content pages -----------------------------------
  const contentPageInput = z.object({
    kind: z.string().min(1).default('service_page'),
    url: z.string().nullable().optional(),
    slug: z.string().nullable().optional(),
    title: z.string().nullable().optional(),
    meta_description: z.string().nullable().optional(),
    h1: z.string().nullable().optional(),
    body: z.string().nullable().optional(),
    // The AI issue-fix draft for a no_schema/missing_faq_schema/etc. page
    // (routes/ai.ts's buildSeoSchemaPrompt) is JSON-LD, not body text —
    // schema_jsonld is where that lands instead of being discarded.
    schema_jsonld: z.record(z.unknown()).nullable().optional(),
    generated_by: z.string().nullable().optional(),
  });

  app.get('/seo/content-pages', SCALESEO_GATE, async (req) => {
    req.requireRole('viewer');
    return req.db((q) =>
      q.rows(
        `SELECT id, kind, url, slug, title, meta_description, h1, schema_jsonld, status,
                generated_by, published_at, created_at, updated_at
           FROM content_pages
          ORDER BY created_at DESC
          LIMIT 100`,
      ),
    );
  });

  app.post('/seo/content-pages', SCALESEO_GATE, async (req) => {
    req.requireRole('staff');
    const body = contentPageInput.parse(req.body);
    return req.db((q) =>
      q.one(
        `INSERT INTO content_pages
           (org_id, kind, url, slug, title, meta_description, h1, body, schema_jsonld, generated_by, status)
         VALUES (app.current_org(), $1,$2,$3,$4,$5,$6,$7,$8,$9,'draft')
         RETURNING id, kind, url, slug, title, meta_description, h1, body, schema_jsonld, status,
                   generated_by, published_at, created_at, updated_at`,
        [
          body.kind, body.url ?? null, body.slug ?? null, body.title ?? null,
          body.meta_description ?? null, body.h1 ?? null, body.body ?? null,
          body.schema_jsonld ? JSON.stringify(body.schema_jsonld) : null,
          body.generated_by ?? null,
        ],
      ),
    );
  });

  // ---- Operate: leads (all pipeline stages) ------------------------------
  // Was restricted to new/working/qualified ("needing attention"). The
  // Kanban pipeline (Operate) and the Command Center's Customers metric
  // both need every stage — new|working|qualified|customer|lost|dormant —
  // so the filter is gone. LIMIT bumped from 25 (a short "attention" list)
  // to 500 (the whole pipeline); real pagination is parties.js's job later
  // per OPERATE-SPEC.md, not this endpoint, for now.
  //
  // Also backs Operate's dedicated lead list (reply_tag/owner/last-reply
  // fields, `sort=recent` + `tag` filter) — one endpoint, two frontends,
  // rather than a second query that could quietly drift from this one.
  const leadsQuery = z.object({
    tag: z.enum(['interested', 'not_now', 'not_a_fit', 'question']).optional(),
    sort: z.enum(['attention', 'recent']).default('attention'),
  });

  app.get('/operate/leads', OPERATE_GATE, async (req) => {
    req.requireRole('viewer');
    const { tag, sort } = leadsQuery.parse(req.query);
    const order = sort === 'recent'
      ? 'p.last_activity_at DESC NULLS LAST, p.first_seen_at DESC'
      : 'p.last_activity_at NULLS FIRST, p.first_seen_at DESC';

    return req.db((q) =>
      q.rows(
        `SELECT p.id, p.display_name, p.lifecycle, p.city, p.last_activity_at,
                p.first_seen_at, t.channel, t.source,
                p.owner_user_id, p.reply_tag, p.reply_tag_source, u.full_name AS owner_name,
                p.is_high_value, p.budget_min::text AS budget_min, p.budget_max::text AS budget_max,
                (SELECT value FROM party_contacts
                  WHERE party_id = p.id AND channel = 'phone' AND is_primary LIMIT 1) AS phone,
                d.title AS deal_title, d.value::text AS deal_value,
                lr.title AS last_reply_title, lr.body AS last_reply_body, lr.occurred_at AS last_reply_at
           FROM parties p
      LEFT JOIN attribution_touches t ON t.id = p.first_touch_id
      LEFT JOIN users u ON u.id = p.owner_user_id
      LEFT JOIN LATERAL (
                SELECT title, value FROM deals
                 WHERE party_id = p.id AND status = 'open'
                 ORDER BY created_at DESC LIMIT 1
              ) d ON true
      LEFT JOIN LATERAL (
                SELECT title, body, occurred_at FROM timeline_events
                 WHERE party_id = p.id AND event_type = 'grow.reply'
                 ORDER BY occurred_at DESC LIMIT 1
              ) lr ON true
          WHERE p.is_lead AND p.deleted_at IS NULL
            AND ($1::app.reply_tag IS NULL OR p.reply_tag = $1)
          ORDER BY p.is_high_value DESC, ${order}
          LIMIT 500`,
        [tag ?? null],
      ),
    );
  });

  // ---- Operate: upcoming job schedule ------------------------------------
  // Read-only, same shape as every other Operate list here — no write
  // surface, no new table. Feeds the Job Scheduling widget on the Kanban's
  // sidebar; work_orders has no other list endpoint today (only the
  // today/week counts in /command/summary), so this is additive, not a
  // replacement for anything.
  app.get('/operate/schedule', OPERATE_GATE, async (req) => {
    req.requireRole('viewer');
    return req.db((q) =>
      q.rows<{ id: string; title: string; status: string; scheduled_start: string | null; display_name: string }>(
        `SELECT wo.id, wo.title, wo.status, wo.scheduled_start, p.display_name
           FROM work_orders wo
           JOIN parties p ON p.id = wo.party_id
          WHERE wo.scheduled_start >= now() - interval '1 hour'
            AND wo.status NOT IN ('cancelled')
          ORDER BY wo.scheduled_start ASC
          LIMIT 8`,
      ),
    );
  });

  // ---- Operate: money ---------------------------------------------------
  app.get('/operate/money', OPERATE_GATE, async (req) => {
    req.requireRole('viewer');
    return req.db(async (q) => ({
      overdue: await q.rows(
        `SELECT i.number, i.total::text, (i.total - i.amount_paid)::text AS owed,
                i.due_on, p.display_name,
                (current_date - i.due_on)::int AS days_overdue
           FROM invoices i JOIN parties p ON p.id = i.party_id
          WHERE i.status IN ('sent','partial','overdue') AND i.due_on < current_date
          ORDER BY i.due_on
          LIMIT 20`,
      ),
      upcoming: await q.one<{ count: number; total: string }>(
        `SELECT count(*)::int AS count,
                COALESCE(sum(total - amount_paid), 0)::text AS total
           FROM invoices
          WHERE status IN ('sent','partial') AND due_on >= current_date`,
      ),
    }));
  });
}
