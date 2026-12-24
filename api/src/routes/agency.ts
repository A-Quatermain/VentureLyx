/**
 * Venturelyx :: cross-org attention overview — for anyone who belongs to
 * more than one organization, not staff-only. Sized up 2026-12-24 after
 * finding the one platform-staff account already holds memberships in 9
 * of 13 real client orgs, informally managing them today with no tooling
 * beyond the org switcher's plain name/health list — switching into each
 * one just to see whether anything needs attention there. The mechanism
 * (memberships) is the same one a genuine multi-business owner already
 * uses, so this isn't staff-gated: it's useful to either.
 *
 * Mirrors routes/auth.ts's /auth/me exactly on purpose: withPlatform,
 * scoped by the session's own user_id (never client input), no
 * req.db()/tenant context at all since this deliberately spans every org
 * the caller belongs to in one query rather than one org at a time.
 *
 * A count is null, not 0, when the relevant module is off for that org —
 * "zero pending" and "not tracked here" must never look the same, or an
 * owner could read a disabled module's silence as "all clear."
 */
import type { FastifyInstance } from 'fastify';
import { withPlatform } from '../lib/db.js';
import { HttpError } from '../plugins/context.js';

export default async function agencyRoutes(app: FastifyInstance) {
  app.get('/agency/overview', async (req) => {
    const sess = req.session;
    if (!sess) throw new HttpError(401, 'Not signed in', 'unauthenticated');

    return withPlatform((q) =>
      q.rows<{
        id: string; name: string; slug: string; role: string;
        health: number | null; siteCount: number;
        pendingApprovals: number | null; newLeads: number | null; reviewsAwaitingReply: number | null;
      }>(
        `SELECT o.id, o.name, o.slug, m.role,
                health_row.health, COALESCE(site_row.n, 0)::int AS "siteCount",
                CASE WHEN o.modules->>'build' = 'true' THEN COALESCE(approvals.n, 0) ELSE NULL END AS "pendingApprovals",
                CASE WHEN o.modules->>'operate' = 'true' THEN COALESCE(leads.n, 0) ELSE NULL END AS "newLeads",
                CASE WHEN o.modules->>'reviews' = 'true' THEN COALESCE(reviews.n, 0) ELSE NULL END AS "reviewsAwaitingReply"
           FROM memberships m
           JOIN organizations o ON o.id = m.org_id
      LEFT JOIN LATERAL (
                  SELECT sc.health
                    FROM seo_scores sc
                    JOIN seo_sites s ON s.id = sc.site_id
                   WHERE s.org_id = o.id AND s.is_primary AND s.in_health_score
                   ORDER BY sc.computed_at DESC
                   LIMIT 1
                ) health_row ON true
      LEFT JOIN LATERAL (
                  SELECT count(*)::int AS n FROM seo_sites s WHERE s.org_id = o.id
                ) site_row ON true
      LEFT JOIN LATERAL (
                  SELECT count(*)::int AS n FROM build_actions WHERE org_id = o.id AND status = 'proposed'
                ) approvals ON true
      LEFT JOIN LATERAL (
                  SELECT count(*)::int AS n FROM parties
                   WHERE org_id = o.id AND lifecycle = 'new' AND deleted_at IS NULL
                ) leads ON true
      LEFT JOIN LATERAL (
                  SELECT count(*)::int AS n FROM reviews WHERE org_id = o.id AND response_status = 'none'
                ) reviews ON true
          WHERE m.user_id = $1 AND o.deleted_at IS NULL
          ORDER BY o.name`,
        [sess.user_id],
      ),
    );
  });
}
