/**
 * Venturelyx :: founder metrics computation (Part 4 of the 2026-12-24
 * brief). Split out of routes/adminMetrics.ts so it can be exercised
 * directly in a test script, same as lib/setupProgress.ts.
 *
 * Every number here is read-only — nothing here ever writes to Stripe or
 * changes a price, plan, or trial term (the brief's own hard rule). MRR
 * is the one live Stripe call (lib/stripe.ts's resolvePrice, cached 5
 * minutes) — it fails open to null rather than throwing, since a
 * placeholder/misconfigured key on a non-prod environment must not take
 * every other number down with it.
 *
 * No subscription-status-history table exists yet, so "churn" and
 * "trial-to-paid" below are both honest approximations from the single
 * current-status row billing_subscriptions already keeps — see each
 * query's own comment for exactly what it can and can't tell apart.
 */
import { LIVE_ORG_STATUSES } from './orgStatus.js';
import type { Querier } from './db.js';
import { resolvePrice } from './stripe.js';
import { MODULE_KEYS } from './moduleKeys.js';

export interface AdminMetrics {
  signups_by_day: { day: string; count: number }[];
  active_trials: number;
  trial_to_paid: { resolved: number; converted: number; rate: number | null };
  mrr: { amount_cents: number | null; active_subscribers: number; error: string | null };
  churn: { canceled_this_month: number; active_base: number; rate: number | null };
  active_orgs: number;
  module_usage: { module: string; org_count: number }[];
  approval_actions_by_day: { day: string; count: number }[];
  attribution: { source: string; signups: number; trials: number; paid: number }[];
}

export async function computeFounderMetrics(q: Querier): Promise<AdminMetrics> {
  const [
    signupsByDay, activeTrials, trialResolution, activeSubCount,
    churnRow, activeOrgs, moduleCounts, approvalByDay, attributionRows,
  ] = await Promise.all([
    q.rows<{ day: string; n: string | number }>(
      `SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day, count(*) AS n
         FROM organizations
        WHERE created_at > now() - interval '30 days' AND status != 'prospect'
        GROUP BY 1 ORDER BY 1`,
    ),
    q.one<{ n: string | number }>(
      `SELECT count(*) AS n FROM billing_subscriptions WHERE status = 'trialing'`,
    ),
    // "Resolved" = no longer trialing, one way or another — converted
    // (ever_active_at set, even if later canceled) vs never activated at
    // all (incomplete_expired, canceled straight out of trial, …).
    q.one<{ resolved: string | number; converted: string | number }>(
      `SELECT count(*) FILTER (WHERE status != 'trialing') AS resolved,
              count(*) FILTER (WHERE status != 'trialing' AND ever_active_at IS NOT NULL) AS converted
         FROM billing_subscriptions`,
    ),
    q.one<{ n: string | number }>(
      `SELECT count(*) AS n FROM billing_subscriptions WHERE status = 'active'`,
    ),
    // Approximation, not a ledger: "canceled this calendar month" over
    // "was ever a paying customer and not already canceled before this
    // month began" — updated_at is the only timestamp this table has for
    // when a status last changed, so a subscription that flipped states
    // more than once in the same month is undercounted as a churn event,
    // not overcounted.
    q.one<{ canceled_this_month: string | number; active_base: string | number }>(
      `SELECT
         count(*) FILTER (WHERE status = 'canceled' AND updated_at >= date_trunc('month', now())) AS canceled_this_month,
         count(*) FILTER (
           WHERE ever_active_at IS NOT NULL
             AND (status != 'canceled' OR updated_at >= date_trunc('month', now()))
         ) AS active_base
       FROM billing_subscriptions`,
    ),
    q.one<{ n: string | number }>(
      `SELECT count(*) AS n FROM organizations WHERE status IN ${LIVE_ORG_STATUSES} AND deleted_at IS NULL`,
    ),
    q.rows<{ module: string; n: string | number }>(
      `SELECT m.module, count(*) AS n
         FROM organizations o, unnest($1::text[]) AS m(module)
        WHERE o.deleted_at IS NULL AND o.status != 'prospect'
          AND coalesce((o.modules ->> m.module)::boolean, false)
        GROUP BY m.module`,
      [MODULE_KEYS as unknown as string[]],
    ),
    q.rows<{ day: string; n: string | number }>(
      `SELECT to_char(date_trunc('day', resolved_at), 'YYYY-MM-DD') AS day, count(*) AS n
         FROM build_actions
        WHERE status = 'approved' AND resolved_at > now() - interval '30 days'
        GROUP BY 1 ORDER BY 1`,
    ),
    q.rows<{ source: string | null; signups: string | number; trials: string | number; paid: string | number }>(
      `SELECT o.utm_source AS source,
              count(*) AS signups,
              count(*) FILTER (WHERE bs.status = 'trialing') AS trials,
              count(*) FILTER (WHERE bs.ever_active_at IS NOT NULL) AS paid
         FROM organizations o
         LEFT JOIN billing_subscriptions bs ON bs.org_id = o.id
        WHERE o.deleted_at IS NULL AND o.status != 'prospect'
        GROUP BY o.utm_source
        ORDER BY signups DESC`,
    ),
  ]);

  let mrr: AdminMetrics['mrr'];
  try {
    const price = await resolvePrice('platform_monthly');
    mrr = { amount_cents: (price.unit_amount ?? 0) * Number(activeSubCount?.n ?? 0), active_subscribers: Number(activeSubCount?.n ?? 0), error: null };
  } catch (err) {
    mrr = { amount_cents: null, active_subscribers: Number(activeSubCount?.n ?? 0), error: err instanceof Error ? err.message : String(err) };
  }

  const resolved = Number(trialResolution?.resolved ?? 0);
  const converted = Number(trialResolution?.converted ?? 0);
  const activeBase = Number(churnRow?.active_base ?? 0);
  const canceledThisMonth = Number(churnRow?.canceled_this_month ?? 0);

  return {
    signups_by_day: signupsByDay.map((r) => ({ day: r.day, count: Number(r.n) })),
    active_trials: Number(activeTrials?.n ?? 0),
    trial_to_paid: { resolved, converted, rate: resolved > 0 ? converted / resolved : null },
    mrr,
    churn: { canceled_this_month: canceledThisMonth, active_base: activeBase, rate: activeBase > 0 ? canceledThisMonth / activeBase : null },
    active_orgs: Number(activeOrgs?.n ?? 0),
    module_usage: moduleCounts.map((r) => ({ module: r.module, org_count: Number(r.n) })),
    approval_actions_by_day: approvalByDay.map((r) => ({ day: r.day, count: Number(r.n) })),
    attribution: attributionRows.map((r) => ({
      source: r.source ?? 'direct / unknown',
      signups: Number(r.signups), trials: Number(r.trials), paid: Number(r.paid),
    })),
  };
}
