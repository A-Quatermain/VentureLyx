/**
 * Venturelyx :: post-signup onboarding — status for the "paste your
 * website" flow and its starter checklist (docs/specs/company-memory.md's
 * "paste a URL" section). The actual fill happens at the existing
 * POST /company-memory/fill-from-url; this file is just the state this
 * one-time flow needs to know which screen to show and when to stop
 * showing itself.
 *
 * Deliberately its own flag (settings.onboarding_dismissed), not
 * setup.ts's setup_dismissed — that's a different, always-visible
 * checklist (website/business/cities/services/...) aimed at an ongoing
 * audience; this one is a one-time, skippable screen shown right after
 * signup and never again once dismissed.
 */
import type { FastifyInstance } from 'fastify';
import { audit } from '../lib/auth.js';
import { getCompanyMemory } from '../lib/companyMemory.js';

export default async function onboardingRoutes(app: FastifyInstance) {
  app.get('/onboarding/status', async (req) => {
    req.requireRole('viewer');
    const orgId = req.ctx.orgId!;
    return req.db(async (q) => {
      const [org, memory, intakeKey, site, leadSource] = await Promise.all([
        q.one<{ settings: Record<string, unknown> | null }>(`SELECT settings FROM organizations WHERE id = $1`, [orgId]),
        getCompanyMemory(q, orgId),
        q.one(`SELECT 1 FROM operate_intake_keys WHERE org_id = $1 AND revoked_at IS NULL`, [orgId]),
        q.one(`SELECT 1 FROM seo_sites WHERE org_id = $1`, [orgId]),
        q.one(`SELECT 1 FROM leadsource_settings WHERE org_id = $1`, [orgId]),
      ]);
      return {
        dismissed: org?.settings?.onboarding_dismissed === true,
        hasMemory: memory !== null,
        checklist: {
          websiteFormConnected: intakeKey !== null,
          scaleSeoSiteAdded: site !== null,
          leadSourceAreaPicked: leadSource !== null,
        },
      };
    });
  });

  app.post('/onboarding/dismiss', async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const orgId = req.ctx.orgId!;
    return req.db(async (q) => {
      const current = await q.one<{ settings: Record<string, unknown> | null }>(
        `SELECT settings FROM organizations WHERE id = $1`, [orgId],
      );
      const merged = { ...(current?.settings ?? {}), onboarding_dismissed: true };
      await q.exec(`UPDATE organizations SET settings = $1 WHERE id = $2`, [JSON.stringify(merged), orgId]);
      await audit(q, { orgId, actorUser: sess.user_id, action: 'onboarding.dismiss', ip: req.ip });
      return { ok: true };
    });
  });
}
