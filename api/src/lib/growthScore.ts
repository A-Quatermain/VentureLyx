/**
 * Venturelyx :: Command Center Growth Score.
 *
 * Replaces the bug this exists to fix: the Growth Score tile in
 * web/src/app/(app)/home/page.tsx used to render summary.seo.health
 * directly — identical to the SEO Score tile right next to it, with no
 * reputation or sales signal in it at all. This blends four sub-scores
 * (0-100 each): Visibility (ScaleSEO), Reputation (Reviews), Sales
 * (Operate), Lead response (Operate, docs/specs/speed-to-lead.md) — see
 * routes/data.ts's GET /command/summary for where the raw inputs are
 * queried.
 *
 * Module-aware: a dimension is included only if its module is enabled
 * for the org (organizations.modules — missing key means enabled, same
 * rule as lib/moduleAccess.ts). The composite weights renormalize across
 * whichever dimensions are included, so an org without e.g. the Reviews
 * module isn't penalized for a module it doesn't have. A module that IS
 * enabled but has no data yet (e.g. Reviews on, zero reviews) is NOT
 * excluded — it's a real, low score that should drag the composite
 * down, same as it would for a human looking at an empty Reviews tab.
 */

export type ModuleMap = Record<string, boolean> | null;

export const moduleEnabled = (modules: ModuleMap, key: string): boolean => modules?.[key] !== false;

export interface GrowthScoreInputs {
  modules: ModuleMap;

  // Visibility (ScaleSEO)
  seoHealth: number | null;         // seo_scores.health for the primary site, null if no score exists yet
  marketTargetsTotal: number;       // count of market_targets rows for this org
  marketTargetsInTop20: number;     // of those, current_position <= 20
  gbpConnected: boolean;

  // Reputation (Reviews)
  reviewCount: number;
  avgRating: number | null;         // 0-5
  reviewsLast30d: number;
  repliedCount: number;             // response_status = 'published'

  // Sales / momentum (Operate)
  thisMonthRevenue: number;
  lastMonthRevenue: number;
  newLeads30d: number;
  dealsTotal: number;
  dealsWon: number;
  invoicedTotal: number;
  invoicedPaid: number;

  // Lead response (Operate, docs/specs/speed-to-lead.md) — both over the
  // trailing 30 days, same window as newLeads30d above. null median means
  // no lead in that window has first_response_at set yet (not zero leads
  // — see leadsRespondedIn30d, which distinguishes "no data" from "every
  // response was instant").
  medianResponseMinutes: number | null;
  leadsRespondedIn30d: number;
  leadsWaitingOver15m: number;

  // Show rate (Operate, Part 3 appointments) — trailing 90 days (wider
  // than the 30-day windows above since a small org's appointment volume
  // is naturally lower than its lead volume). showedOrNoShow90d is the
  // denominator (resolved appointments only — 'scheduled' and
  // 'cancelled' are excluded, same "don't score what hasn't happened
  // yet" rule leadResponse's own backlog metric follows).
  showedOrNoShow90d: number;
  showed90d: number;
}

export interface GrowthScoreResult {
  score: number | null;        // null => "—", not enough data anywhere to say
  visibility: number | null;   // null only when the ScaleSEO module itself is disabled
  reputation: number | null;   // null only when the Reviews module itself is disabled
  sales: number | null;        // null only when the Operate module itself is disabled
  leadResponse: number | null; // null only when the Operate module itself is disabled
  showRate: number | null;     // null only when the Operate module itself is disabled
}

interface WeightedPart { weight: number; value: number }

/** Weighted mean, renormalized over whichever parts are actually present —
 *  the same "divide by the weights you actually used" rule the brief asks
 *  for at both the sub-score level (e.g. Visibility missing seo_health)
 *  and the composite level (a dimension excluded by its module toggle). */
function weightedAvg(parts: WeightedPart[]): number | null {
  const totalWeight = parts.reduce((sum, p) => sum + p.weight, 0);
  if (totalWeight <= 0) return null;
  const sum = parts.reduce((s, p) => s + p.weight * p.value, 0);
  return sum / totalWeight;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi);

export function computeGrowthScore(inputs: GrowthScoreInputs): GrowthScoreResult {
  const includeVisibility = moduleEnabled(inputs.modules, 'scaleseo');
  const includeReputation = moduleEnabled(inputs.modules, 'reviews');
  const includeSales = moduleEnabled(inputs.modules, 'operate');

  // --- Visibility: can customers find them -------------------------------
  let visibility: number | null = null;
  let visibilityHasData = false;
  if (includeVisibility) {
    const parts: WeightedPart[] = [];
    if (inputs.seoHealth != null) {
      parts.push({ weight: 0.60, value: inputs.seoHealth });
      visibilityHasData = true;
    }
    if (inputs.marketTargetsTotal > 0) {
      parts.push({ weight: 0.25, value: (inputs.marketTargetsInTop20 / inputs.marketTargetsTotal) * 100 });
      visibilityHasData = true;
    }
    // Whether Google Business is connected is always a real, computable
    // answer (yes or no) — never "missing data" the way a never-run SEO
    // scan is, so this weight is always present.
    parts.push({ weight: 0.15, value: inputs.gbpConnected ? 100 : 0 });
    visibility = weightedAvg(parts);
  }

  // --- Reputation: do they look trustworthy -------------------------------
  let reputation: number | null = null;
  let reputationHasData = false;
  if (includeReputation) {
    const hasReviews = inputs.reviewCount > 0;
    const volume = Math.min(inputs.reviewCount / 20, 1) * 100;
    const rating = hasReviews ? (inputs.avgRating ?? 0) / 5 * 100 : 0;
    // 2 new reviews in the trailing 30 days -> full recency score — the
    // same per-month rate the old 90-day/5-review threshold implied.
    const recency = Math.min(inputs.reviewsLast30d / 2, 1) * 100;
    const response = hasReviews ? (inputs.repliedCount / inputs.reviewCount) * 100 : 0;
    reputation = 0.40 * volume + 0.30 * rating + 0.20 * recency + 0.10 * response;
    reputationHasData = hasReviews;
  }

  // --- Sales / momentum: is the business actually growing -----------------
  let sales: number | null = null;
  let salesHasData = false;
  if (includeSales) {
    const revenueTrend = inputs.lastMonthRevenue > 0
      ? clamp(inputs.thisMonthRevenue / inputs.lastMonthRevenue, 0, 1.5) / 1.5 * 100
      : (inputs.thisMonthRevenue > 0 ? 70 : 0);
    const leadFlow = Math.min(inputs.newLeads30d / 20, 1) * 100;
    const conversion = inputs.dealsTotal > 0 ? (inputs.dealsWon / inputs.dealsTotal) * 100 : 0;

    const parts: WeightedPart[] = [
      { weight: 0.40, value: revenueTrend },
      { weight: 0.20, value: leadFlow },
      { weight: 0.25, value: conversion },
    ];
    if (inputs.invoicedTotal > 0) {
      parts.push({ weight: 0.15, value: (inputs.invoicedPaid / inputs.invoicedTotal) * 100 });
    }
    sales = weightedAvg(parts);
    salesHasData = inputs.thisMonthRevenue > 0 || inputs.lastMonthRevenue > 0
      || inputs.newLeads30d > 0 || inputs.dealsTotal > 0 || inputs.invoicedTotal > 0;
  }

  // --- Lead response: how fast do new leads get a first touch -------------
  // Gated on the same Operate module as Sales — a lead with no owner to
  // respond isn't a Venturelyx-measurable dimension for that org.
  let leadResponse: number | null = null;
  let leadResponseHasData = false;
  if (includeSales) {
    // Speed: 100 at a 15-minute median (the spec's own target), decaying
    // to 0 by a 75-minute median — picked so "about an hour, on average"
    // reads as a real but recoverable problem rather than an instant zero.
    const speed = inputs.medianResponseMinutes != null
      ? clamp(100 - (inputs.medianResponseMinutes - 15) * 1.5, 0, 100)
      : 0;
    // Backlog: share of this window's new leads that are currently
    // waiting past 15 minutes with no response at all yet.
    const backlog = inputs.newLeads30d > 0
      ? clamp(100 - (inputs.leadsWaitingOver15m / inputs.newLeads30d) * 100, 0, 100)
      : 100;
    leadResponse = inputs.medianResponseMinutes != null
      ? weightedAvg([{ weight: 0.6, value: speed }, { weight: 0.4, value: backlog }])
      : backlog;
    leadResponseHasData = inputs.newLeads30d > 0;
  }

  // --- Show rate: of appointments that happened, how many showed ----------
  // Gated on the same Operate module — appointments ships as a feature of
  // Operate, not a separately toggleable module (see routes/appointments.ts's
  // own header).
  let showRate: number | null = null;
  let showRateHasData = false;
  if (includeSales) {
    showRate = inputs.showedOrNoShow90d > 0
      ? (inputs.showed90d / inputs.showedOrNoShow90d) * 100
      : null;
    showRateHasData = inputs.showedOrNoShow90d > 0;
  }

  // --- Composite -----------------------------------------------------------
  const compositeParts: WeightedPart[] = [];
  if (visibility != null) compositeParts.push({ weight: 0.25, value: visibility });
  if (reputation != null) compositeParts.push({ weight: 0.25, value: reputation });
  if (sales != null) compositeParts.push({ weight: 0.30, value: sales });
  if (leadResponse != null) compositeParts.push({ weight: 0.20, value: leadResponse });
  // Weight is on top of (not carved out of) the other four, same as every
  // module-gated weight here — weightedAvg renormalizes by whatever
  // weights actually end up present, so an org with no appointment
  // history yet (showRate null) sees the other four exactly as before,
  // unchanged by this field's addition.
  if (showRate != null) compositeParts.push({ weight: 0.15, value: showRate });

  // Not "every included dimension happens to compute to a low number" —
  // specifically whether there's any real underlying signal (a scan ever
  // run, a review ever left, a lead/deal/invoice ever recorded) anywhere
  // in an included dimension. An enabled-but-never-touched module still
  // produces a real (low) sub-score above; this is only about whether the
  // composite is worth showing as a number at all versus "—".
  const hasAnyData = visibilityHasData || reputationHasData || salesHasData
    || leadResponseHasData || showRateHasData;
  const compositeRaw = hasAnyData ? weightedAvg(compositeParts) : null;

  return {
    score: compositeRaw != null ? Math.round(compositeRaw) : null,
    visibility: visibility != null ? Math.round(visibility) : null,
    reputation: reputation != null ? Math.round(reputation) : null,
    showRate: showRate != null ? Math.round(showRate) : null,
    sales: sales != null ? Math.round(sales) : null,
    leadResponse: leadResponse != null ? Math.round(leadResponse) : null,
  };
}
