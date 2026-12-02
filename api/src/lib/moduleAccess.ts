/**
 * Venturelyx :: module access enforcement.
 *
 * organizations.modules (db/migrations/001_platform_core.sql) existed and
 * was returned by /auth/me, but for a long time nothing read or wrote it
 * except the admin console's per-org toggle (routes/admin.ts) — so it
 * recorded intent with no enforcement anywhere. This is the enforcement
 * half.
 *
 * Rules, current as of the billable-modules default flip:
 *   - moduleGate() gates EVERY method, reads included. There is no
 *     "read-only while locked" carve-out any more: a disabled module (the
 *     default for every key in BILLABLE_MODULES, see
 *     lib/billingEntitlements.ts) means the org cannot see or touch that
 *     module's data at all until it's granted — by an active Stripe
 *     subscription (the webhook writes the key explicitly true) or an
 *     admin grant (routes/admin.ts's per-org/bulk toggle). That is a
 *     deliberate reversal of this file's original "missing key = enabled"
 *     rule, which existed only because every pre-existing org needed an
 *     explicit backfill first — see db/migrations and the chat response
 *     this flip shipped with for the backfill that made it safe.
 *   - A caller passes defaultEnabled explicitly at every call site rather
 *     than relying on the parameter's own default, specifically so a
 *     reviewer never has to go check what "missing" means for a given
 *     module — it's always written at the point of use.
 *   - Command Center is never gated — it isn't one of the toggleable
 *     modules and has no route file of its own to attach this to; the
 *     /command/* routes in data.ts simply never call this. Same for the
 *     two Command Center AI features (growth-strategist,
 *     metric-explanation) in routes/ai.ts.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { HttpError } from '../plugins/context.js';

/**
 * A Fastify preHandler. Attach to a whole route file with
 * `app.addHook('preHandler', moduleGate('operate', false))` when every
 * route in that file belongs to one module (operate.ts, grow.ts,
 * reviews.ts), or to a single route's options (`{ preHandler:
 * moduleGate('scaleseo', false) }`) when a file mixes modules (data.ts,
 * ai.ts, settings.ts, integrations.ts). A route can carry more than one —
 * e.g. an AI-drafting route under ScaleSEO needs both
 * `moduleGate('scaleseo', false)` (the feature it drafts into) and
 * `moduleGate('ai_team', false)` (the AI layer itself, sold and gated
 * separately) — Fastify accepts `preHandler: [gate1, gate2]`.
 */
export function moduleGate(moduleKey: string, defaultEnabled: boolean) {
  return async (req: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    if (!req.ctx.orgId) return; // no org context yet — the route's own requireAuth/requireRole handles this

    const row = await req.db((q) =>
      q.one<{ modules: Record<string, boolean> | null }>(
        `SELECT modules FROM organizations WHERE id = $1`,
        [req.ctx.orgId],
      ),
    );

    const value = row?.modules?.[moduleKey];
    const isEnabled = value === undefined ? defaultEnabled : value;
    if (!isEnabled) {
      throw new HttpError(
        403,
        `The ${moduleKey} module is turned off for this business. Ask your account team to turn it back on.`,
        'module_disabled',
      );
    }
  };
}

/** Same default-aware check as moduleGate, for a non-HTTP call site that
 *  needs a plain boolean rather than a preHandler. */
export function isModuleEnabled(
  modules: Record<string, boolean> | null | undefined, moduleKey: string, defaultEnabled: boolean,
): boolean {
  const value = modules?.[moduleKey];
  return value === undefined ? defaultEnabled : value;
}
