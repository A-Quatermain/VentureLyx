/**
 * Venturelyx :: subscription -> organizations.modules entitlements.
 *
 * The webhook (routes/billing.ts) is the ONLY writer of this mapping —
 * checkout and portal never touch organizations.modules directly, only
 * Stripe's own events, applied here, do. That's what keeps entitlements
 * from ever drifting out of sync with what Stripe actually thinks the
 * customer is paying for.
 *
 * BILLABLE_MODULES is every module key a Stripe price can grant — not the
 * full MODULE_KEYS list in routes/admin.ts, which also includes 'build'
 * and 'source' (not live yet, nothing to sell). A module outside this set
 * is untouched by billing entirely and keeps moduleAccess.ts's existing
 * "missing key = enabled" default.
 *
 * LOOKUP_KEY_MODULES, v2 catalog (4 tiers, confirmed): Platform is the
 * entry tier (Operate only). Growth Partner adds the two named growth
 * surfaces (ScaleSEO, Reviews). Launch & Growth and Founding Business are
 * both the full white-glove bundle, every module including Grow and AI
 * Team — Founding is priced differently (scripts/stripeCatalog.ts /
 * routes/growthScans.ts's Subscription Schedule), never featured
 * differently. Only recurring lookup_keys appear here: a one-time setup-fee
 * price (launch_growth_setup, founding_setup) is billed as an invoice item
 * alongside checkout, never as a subscription item, so it never shows up in
 * sub.items.data and has nothing to map.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Querier } from './db.js';
import { HttpError } from '../plugins/context.js';

export const BILLABLE_MODULES = ['operate', 'scaleseo', 'grow', 'ai_team', 'reviews'] as const;
export type BillableModule = (typeof BILLABLE_MODULES)[number];

const ALL_MODULES: BillableModule[] = [...BILLABLE_MODULES];

export const LOOKUP_KEY_MODULES: Record<string, BillableModule[]> = {
  platform_monthly: ['operate'],
  growth_partner_monthly: ['operate', 'scaleseo', 'reviews'],
  launch_growth_monthly: ALL_MODULES,
  founding_monthly: ALL_MODULES,
  // Internal/owned orgs only (stripeCatalogSpec.ts's 'internal' product) —
  // same full set as launch_growth/founding, just at $0. Confirmed against
  // the 4 pre-entitlements orgs before this was added: their
  // organizations.modules already carries all 5 of these explicitly true,
  // so subscribing them here is a no-op, never a silent revoke.
  internal_monthly: ALL_MODULES,
};

export function modulesForLookupKeys(lookupKeys: string[]): Set<BillableModule> {
  const unlocked = new Set<BillableModule>();
  for (const key of lookupKeys) {
    for (const m of LOOKUP_KEY_MODULES[key] ?? []) unlocked.add(m);
  }
  return unlocked;
}

// Statuses that actually grant access. 'past_due' is deliberately included
// — the brief's own grace-period rule: a failed card shows a banner, it
// does not lock anything. 'trialing' (unused today, no trial configured in
// the catalog, but cost nothing to handle correctly if one is added later)
// also grants access. Everything else (canceled, unpaid, incomplete,
// incomplete_expired, paused) does not.
const ACCESS_GRANTING_STATUSES = new Set(['active', 'trialing', 'past_due']);

/**
 * Sets organizations.modules to exactly what this subscription's current
 * status + line items say it should be — every billable module explicitly
 * true or false, never left to the "missing key = enabled" default once an
 * org has a subscription at all. Idempotent: safe to call on every webhook
 * event for this subscription, not just transitions.
 *
 * Safety guard: an access-granting subscription whose lookup key(s) don't
 * match anything in LOOKUP_KEY_MODULES is refused, not treated as "zero
 * modules." A real downgrade always lands on a RECOGNIZED lower tier (even
 * platform_monthly, the smallest, still resolves to ['operate']) — the only
 * way to see zero matches here is a stale or unknown key (e.g. a retired v1
 * module_* price, or a catalog edit this mapping hasn't been updated for),
 * and that must never be read as "this customer gets nothing." No write
 * happens; organizations.modules is left exactly as it was.
 */
export async function syncEntitlements(
  q: Querier, orgId: string, status: string, lookupKeys: string[],
): Promise<void> {
  const accessGranting = ACCESS_GRANTING_STATUSES.has(status);
  const unlocked = accessGranting ? modulesForLookupKeys(lookupKeys) : new Set<BillableModule>();

  if (accessGranting && unlocked.size === 0) {
    console.error(
      { orgId, status, lookupKeys },
      'syncEntitlements: no recognized lookup key for an access-granting subscription — refusing to touch modules',
    );
    return;
  }

  const row = await q.one<{ modules: Record<string, boolean> | null }>(
    `SELECT modules FROM organizations WHERE id = $1`, [orgId],
  );
  const current = row?.modules ?? {};
  const next = { ...current };
  for (const m of BILLABLE_MODULES) {
    next[m] = unlocked.has(m);
  }

  await q.exec(`UPDATE organizations SET modules = $2, updated_at = now() WHERE id = $1`, [orgId, JSON.stringify(next)]);
}

/**
 * Grow sending stays blocked during a trial regardless of tier
 * (docs/specs/trial-plan.md) — explicit and defensive, not just "Grow
 * isn't in this tier's module list," since Launch & Growth/Founding DO
 * include Grow. Same attachment point as moduleGate: `app.addHook(
 * 'preHandler', requireGrowNotTrialing)` right after `moduleGate('grow',
 * false)` in routes/grow.ts.
 */
export async function requireGrowNotTrialing(req: FastifyRequest, _reply: FastifyReply): Promise<void> {
  if (!req.ctx.orgId) return;
  const sub = await req.db((q) =>
    q.one<{ status: string }>(`SELECT status FROM billing_subscriptions WHERE org_id = $1`, [req.ctx.orgId]),
  );
  if (sub?.status === 'trialing') {
    throw new HttpError(
      402, 'Grow isn\'t available during your trial — it unlocks once your first payment goes through.', 'trial_grow_blocked',
    );
  }
}
