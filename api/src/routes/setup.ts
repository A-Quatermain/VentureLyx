/**
 * Venturelyx :: getting-started checklist.
 *
 * Replaced 2026-12-24 (Part 3 of that day's brief) — the previous version
 * of this file tracked a ScaleSEO/Operate-import-focused set of steps
 * (website, business details, cities, services, GSC, import customers/
 * invoices/jobs, review first scan). This version tracks a broader,
 * cross-module "first week" list instead: company profile, lead capture,
 * reviews, booking, team, alerts, growth scan — see lib/setupProgress.ts
 * for exactly what counts as done for each, shared with
 * lib/trialNudge.ts's day-1/3/6 trial nudge emails.
 */
import type { FastifyInstance } from 'fastify';
import { audit } from '../lib/auth.js';
import { getSetupProgress } from '../lib/setupProgress.js';

export default async function setupRoutes(app: FastifyInstance) {

  app.get('/setup/progress', async (req) => {
    req.requireRole('viewer');
    return req.db((q) => getSetupProgress(q));
  });

  // Hides the checklist for everyone in the org — hiding is a real,
  // org-visible change (not "my own view"), so it's gated one grade above
  // viewer, same as the other org-wide UI/ops toggles in this app.
  app.post('/setup/dismiss', async (req) => {
    req.requireRole('manager');
    const sess = req.requireAuth();
    return req.db(async (q) => {
      const current = await q.one<{ settings: Record<string, unknown> | null }>(
        `SELECT settings FROM organizations WHERE id = app.current_org()`,
      );
      const merged = { ...(current?.settings ?? {}), setup_dismissed: true };
      await q.exec(`UPDATE organizations SET settings = $1 WHERE id = app.current_org()`, [JSON.stringify(merged)]);
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'setup.dismiss', ip: req.ip,
      });
      return { ok: true };
    });
  });
}
