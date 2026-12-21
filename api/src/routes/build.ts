/**
 * Venturelyx :: Build module — Approval Inbox. Design record:
 * docs/specs/build-module.md. The actual propose/approve/reject logic
 * lives in lib/buildActions.ts (shared with scripts/buildDailyCycle.ts);
 * this file is just the HTTP surface and the audit trail around it.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit } from '../lib/auth.js';
import { HttpError, requireProvisioned } from '../plugins/context.js';
import { moduleGate } from '../lib/moduleAccess.js';
import { executeBuildAction, rejectBuildAction } from '../lib/buildActions.js';
import type { BuildActionRow } from '../lib/buildActions.js';
import type { Querier } from '../lib/db.js';

const ACTION_FIELDS = `id, kind, entity_type, entity_id, reason, channel,
  draft_subject, draft_body, status, snoozed_until, proposed_at`;

export default async function buildRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireProvisioned);
  app.addHook('preHandler', moduleGate('build', false));

  app.get('/build/inbox', async (req) => {
    req.requireRole('viewer');
    return req.db(async (q) => {
      // Lazily surface snoozes whose time has passed — simpler and more
      // immediate than waiting for tomorrow's daily-cycle run to notice.
      await q.exec(
        `UPDATE build_actions SET status = 'proposed', snoozed_until = NULL
          WHERE status = 'snoozed' AND snoozed_until <= now()`,
      );
      return q.rows(
        `SELECT ${ACTION_FIELDS} FROM build_actions WHERE status = 'proposed' ORDER BY proposed_at ASC`,
      );
    });
  });

  async function loadAction(q: Querier, id: string): Promise<BuildActionRow & { status: string }> {
    const action = await q.one<BuildActionRow & { status: string }>(
      `SELECT id, org_id, kind, entity_type, entity_id, channel, draft_subject, draft_body, status
         FROM build_actions WHERE id = $1`,
      [id],
    );
    if (!action) throw new HttpError(404, 'Not found', 'not_found');
    return action;
  }

  const idParams = z.object({ id: z.string().uuid() });

  app.patch('/build/inbox/:id/approve', async (req) => {
    req.requireRole('staff');
    const sess = req.requireAuth();
    const { id } = idParams.parse(req.params);
    const body = z.object({
      draft_subject: z.string().trim().max(200).nullable().optional(),
      draft_body: z.string().trim().max(4000).nullable().optional(),
    }).parse(req.body);

    return req.db(async (q) => {
      const action = await loadAction(q, id);
      if (action.status !== 'proposed') throw new HttpError(409, 'This action was already resolved.', 'already_resolved');

      if (body.draft_subject !== undefined || body.draft_body !== undefined) {
        await q.exec(
          `UPDATE build_actions SET draft_subject = coalesce($2, draft_subject), draft_body = coalesce($3, draft_body) WHERE id = $1`,
          [id, body.draft_subject, body.draft_body],
        );
        if (body.draft_subject != null) action.draft_subject = body.draft_subject;
        if (body.draft_body != null) action.draft_body = body.draft_body;
      }

      const { smsTo } = await executeBuildAction(q, action, sess.user_id, sess.full_name);

      // An SMS-channel action isn't actually sent yet — it only becomes
      // 'sent' once POST .../sms-opened fires, same hand-off pattern as
      // the rest of the app's sms: links.
      const nextStatus = action.channel === 'sms' ? 'approved' : 'sent';
      const updated = await q.one(
        `UPDATE build_actions SET status = $2, resolved_at = now(), resolved_by = $3 WHERE id = $1 RETURNING ${ACTION_FIELDS}`,
        [id, nextStatus, sess.user_id],
      );

      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'build.action.approve',
        entityType: 'build_actions', entityId: id, ip: req.ip, diff: { kind: action.kind, status: nextStatus },
      });
      // smsTo: the frontend builds the sms:<phone>?body=<draft> link from
      // this — build_actions itself stores no contact info, only entity_id.
      return { ...updated, smsTo };
    });
  });

  app.patch('/build/inbox/:id/edit', async (req) => {
    req.requireRole('staff');
    const sess = req.requireAuth();
    const { id } = idParams.parse(req.params);
    const body = z.object({
      draft_subject: z.string().trim().max(200).nullable().optional(),
      draft_body: z.string().trim().max(4000).optional(),
    }).parse(req.body);

    return req.db(async (q) => {
      const action = await loadAction(q, id);
      if (action.status !== 'proposed') throw new HttpError(409, 'This action was already resolved.', 'already_resolved');

      const updated = await q.one(
        `UPDATE build_actions SET draft_subject = coalesce($2, draft_subject), draft_body = coalesce($3, draft_body), updated_at = now()
          WHERE id = $1 RETURNING ${ACTION_FIELDS}`,
        [id, body.draft_subject, body.draft_body],
      );
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'build.action.edit',
        entityType: 'build_actions', entityId: id, ip: req.ip,
      });
      return updated;
    });
  });

  app.post('/build/inbox/:id/reject', async (req) => {
    req.requireRole('staff');
    const sess = req.requireAuth();
    const { id } = idParams.parse(req.params);

    return req.db(async (q) => {
      const action = await loadAction(q, id);
      if (action.status !== 'proposed') throw new HttpError(409, 'This action was already resolved.', 'already_resolved');

      await rejectBuildAction(q, action);
      const updated = await q.one(
        `UPDATE build_actions SET status = 'rejected', resolved_at = now(), resolved_by = $2 WHERE id = $1 RETURNING ${ACTION_FIELDS}`,
        [id, sess.user_id],
      );
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'build.action.reject',
        entityType: 'build_actions', entityId: id, ip: req.ip,
      });
      return updated;
    });
  });

  app.post('/build/inbox/:id/snooze', async (req) => {
    req.requireRole('staff');
    const sess = req.requireAuth();
    const { id } = idParams.parse(req.params);
    const { days } = z.object({ days: z.number().int().min(1).max(30).default(3) }).parse(req.body ?? {});

    return req.db(async (q) => {
      const action = await loadAction(q, id);
      if (action.status !== 'proposed') throw new HttpError(409, 'This action was already resolved.', 'already_resolved');

      const updated = await q.one(
        `UPDATE build_actions SET status = 'snoozed', snoozed_until = now() + ($2 || ' days')::interval WHERE id = $1 RETURNING ${ACTION_FIELDS}`,
        [id, days],
      );
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'build.action.snooze',
        entityType: 'build_actions', entityId: id, ip: req.ip, diff: { days },
      });
      return updated;
    });
  });

  // Fired once the owner's own Messages app has actually opened — same
  // hand-off pattern as reviews.ts/operate.ts's own sms-opened routes.
  // Nothing here sends anything; it only records that the hand-off happened.
  app.post('/build/inbox/:id/sms-opened', async (req) => {
    req.requireRole('staff');
    const sess = req.requireAuth();
    const { id } = idParams.parse(req.params);

    return req.db(async (q) => {
      const action = await loadAction(q, id);
      if (action.status !== 'approved' || action.channel !== 'sms') {
        throw new HttpError(409, 'This action is not waiting on an SMS hand-off.', 'invalid_state');
      }
      const updated = await q.one(
        `UPDATE build_actions SET status = 'sent' WHERE id = $1 RETURNING ${ACTION_FIELDS}`,
        [id],
      );
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'build.action.sms_opened',
        entityType: 'build_actions', entityId: id, ip: req.ip,
      });
      return updated;
    });
  });
}
