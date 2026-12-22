/**
 * Venturelyx :: Settings > Data — "Export all data" and "Delete
 * organization" (Part 1 of the data-export/account-deletion brief,
 * 2026-12-22). Member-level "Delete my account" is in routes/auth.ts
 * instead — it's an account/session action, not an org one, and fits
 * there next to change-password/MFA-disable.
 *
 * The owner-facing delete here is a SOFT delete with a 30-day restore
 * grace period — a separate, gentler path from lib/orgDelete.ts's
 * existing staff-only immediate hard delete. That function is still what
 * actually removes the data, just later: api/src/scripts/
 * purgeDeletedOrgs.ts calls it once purge_at has passed.
 */
import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { withPlatform } from '../lib/db.js';
import { audit, hashToken } from '../lib/auth.js';
import { HttpError } from '../plugins/context.js';
import { stripe } from '../lib/stripe.js';
import { getObjectStoreClient, getObjectStream } from '../lib/objectStore.js';
import { sendEmail } from '../lib/email.js';
import { orgDeletionScheduledEmail, orgRestoredEmail } from '../lib/emailTemplates.js';

const EXPORT_BUCKET = 'venturelyx-exports';
const RESTORE_TOKEN_TTL_DAYS = 30;
const APP_BASE_URL = process.env.APP_BASE_URL ?? 'https://app.venturelyx.com';

export default async function orgDataRoutes(app: FastifyInstance) {

  // ---- export all data ---------------------------------------------------

  app.post('/data-exports', async (req) => {
    req.requireRole('owner');
    const sess = req.requireAuth();

    return req.db(async (q) => {
      const existing = await q.one(
        `SELECT id FROM org_data_exports WHERE org_id = app.current_org() AND status IN ('queued','running')`,
      );
      if (existing) throw new HttpError(409, 'An export is already in progress for this organization.', 'export_in_progress');

      const row = await q.one<{ id: string }>(
        `INSERT INTO org_data_exports (org_id, requested_by) VALUES (app.current_org(), $1) RETURNING id`,
        [sess.user_id],
      );
      // job_queue is shared across every worker type — kind scopes this
      // to the grow-worker's generic jobs pass (lib/jobQueue.ts), never
      // claimed by the Python crawl/leadsource workers.
      await q.exec(
        `INSERT INTO job_queue (org_id, kind, payload, dedupe_key)
         VALUES (app.current_org(), 'org.data_export', $2::jsonb, $3)`,
        [req.ctx.orgId, JSON.stringify({ export_id: row!.id }), `org.data_export:${req.ctx.orgId}`],
      );
      await audit(q, { orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'org.data_export.requested', ip: req.ip });
      return { ok: true, exportId: row!.id };
    });
  });

  app.get('/data-exports', async (req) => {
    req.requireRole('owner');
    return req.db((q) =>
      q.rows(
        `SELECT id, status, created_at, finished_at, expires_at, error
           FROM org_data_exports WHERE org_id = app.current_org() ORDER BY created_at DESC LIMIT 20`,
      ),
    );
  });

  // Public — reached straight from the emailed link, no login (same
  // reasoning as /auth/reset: a time-limited, single-use, hashed token
  // is the authentication). Scoped with withPlatform, like that route,
  // since there's no session to derive app.current_org() from yet.
  app.get('/data-exports/:id/download', async (req, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { token } = z.object({ token: z.string().min(1) }).parse(req.query);

    const row = await withPlatform((q) =>
      q.one<{ object_key: string; org_id: string }>(
        `SELECT object_key, org_id FROM org_data_exports
          WHERE id = $1 AND download_token_hash = $2 AND status = 'done' AND expires_at > now()`,
        [id, hashToken(token)],
      ),
    );
    if (!row || !row.object_key) throw new HttpError(404, 'This download link is invalid or has expired.', 'not_found');
    if (!getObjectStoreClient()) throw new HttpError(503, 'Object storage is not configured in this environment.', 'no_object_store');

    const stream = await getObjectStream(EXPORT_BUCKET, row.object_key);
    reply.header('Content-Type', 'application/zip');
    reply.header('Content-Disposition', `attachment; filename="venturelyx-export-${id}.zip"`);
    return reply.send(stream);
  });

  // ---- delete organization (owner, soft delete + 30-day grace) ----------

  app.post('/orgs/current/delete', async (req) => {
    req.requireRole('owner');
    const sess = req.requireAuth();
    const orgId = req.ctx.orgId!;
    const { confirmName } = z.object({ confirmName: z.string().min(1) }).parse(req.body);

    const org = await req.db((q) =>
      q.one<{ name: string; slug: string }>(`SELECT name, slug FROM organizations WHERE id = app.current_org()`),
    );
    if (!org) throw new HttpError(404, 'Organization not found', 'not_found');
    if (confirmName.trim() !== org.name) {
      throw new HttpError(400, `Type this organization's exact name ("${org.name}") to confirm.`, 'name_mismatch');
    }

    // Cancel-only, immediately — never "at period end": the org is being
    // shut down now, not left to run out its billing cycle. The hard
    // rule in play here is "no price/plan changes," not "no cancels."
    const sub = await req.db((q) =>
      q.one<{ stripe_subscription_id: string }>(
        `SELECT stripe_subscription_id FROM billing_subscriptions
          WHERE org_id = app.current_org() AND status IN ('active', 'trialing')`,
      ),
    );
    if (sub) {
      await stripe.subscriptions.cancel(sub.stripe_subscription_id);
    }

    const token = randomBytes(32).toString('hex');
    const purgeAt = new Date(Date.now() + RESTORE_TOKEN_TTL_DAYS * 86_400_000);

    await req.db(async (q) => {
      await q.exec(
        `UPDATE organizations
            SET deleted_at = now(), purge_at = $2, delete_requested_by = $3
          WHERE id = app.current_org()`,
        [orgId, purgeAt.toISOString(), sess.user_id],
      );
      // Every session for every member, immediately — this can't be
      // casually undone by just staying logged in; undoing it for real
      // means going through the emailed restore link below, same as a
      // locked-out password reset.
      await q.exec(
        `UPDATE sessions SET revoked_at = now()
          WHERE revoked_at IS NULL AND user_id IN (SELECT user_id FROM memberships WHERE org_id = app.current_org())`,
      );
      await q.exec(
        `INSERT INTO org_restore_tokens (org_id, token_hash, expires_at) VALUES (app.current_org(), $2, $3)`,
        [orgId, hashToken(token), purgeAt.toISOString()],
      );
      await audit(q, {
        orgId, actorUser: sess.user_id, action: 'org.delete_requested', ip: req.ip,
        diff: { purge_at: purgeAt.toISOString(), stripe_subscription_cancelled: !!sub },
      });
    });

    const restoreUrl = `${APP_BASE_URL.replace(/\/$/, '')}/restore-organization?token=${token}`;
    await withPlatform((q) => {
      const { subject, html, text } = orgDeletionScheduledEmail(org.name, purgeAt.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }), restoreUrl);
      return sendEmail(q, { to: sess.email, subject, html, text, template: 'org_deletion_scheduled', orgId });
    });

    return { ok: true, purgeAt: purgeAt.toISOString() };
  });

  // Public, no login — every session for this org's members was revoked
  // the moment deletion was requested, so there is no session to restore
  // into; this is the only way back, same shape as /auth/reset.
  app.post('/orgs/restore', {
    config: { rateLimit: { max: 10, timeWindow: '30 minutes' } },
  }, async (req) => {
    const { token } = z.object({ token: z.string().min(1) }).parse(req.body);

    const row = await withPlatform((q) =>
      q.one<{ id: string; org_id: string }>(
        `SELECT id, org_id FROM org_restore_tokens
          WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()`,
        [hashToken(token)],
      ),
    );
    if (!row) throw new HttpError(400, 'This restore link is invalid or has expired.', 'invalid_token');

    const org = await withPlatform(async (q) => {
      await q.exec(`UPDATE org_restore_tokens SET used_at = now() WHERE id = $1`, [row.id]);
      const updated = await q.one<{ id: string; name: string }>(
        `UPDATE organizations SET deleted_at = NULL, purge_at = NULL, delete_requested_by = NULL
          WHERE id = $1 RETURNING id, name`,
        [row.org_id],
      );
      if (updated) {
        await audit(q, { orgId: updated.id, actorUser: null, action: 'org.restored', ip: req.ip });
      }
      return updated;
    });
    if (!org) throw new HttpError(404, 'Organization not found', 'not_found');

    const owners = await withPlatform((q) =>
      q.rows<{ email: string }>(
        `SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id
          WHERE m.org_id = $1 AND m.role = 'owner' AND u.deleted_at IS NULL`,
        [org.id],
      ),
    );
    await withPlatform((q) => {
      const { subject, html, text } = orgRestoredEmail(org.name, `${APP_BASE_URL.replace(/\/$/, '')}/sign-in`);
      return Promise.all(owners.map((o) => sendEmail(q, { to: o.email, subject, html, text, template: 'org_restored', orgId: org.id })));
    });

    return { ok: true, orgName: org.name };
  });
}
