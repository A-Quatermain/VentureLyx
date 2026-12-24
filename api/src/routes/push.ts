/**
 * Venturelyx :: web push subscribe/preferences (Part 5 of the
 * 2026-12-24 brief). No requireProvisioned here, same as settings.ts
 * and setup.ts — deciding whether to get notified about leads is part
 * of the authenticated onboarding/settings area a pre-payment org must
 * still be able to reach (see requireProvisioned's own comment in
 * plugins/context.ts).
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError } from '../plugins/context.js';
import { getVapidPublicKey } from '../lib/webPush.js';

const subscribeInput = z.object({
  endpoint: z.string().trim().url(),
  keys: z.object({
    p256dh: z.string().trim().min(1),
    auth: z.string().trim().min(1),
  }),
});

const preferencesInput = z.object({
  notify_new_lead: z.boolean().optional(),
  notify_high_value_lead: z.boolean().optional(),
  notify_approval_pending: z.boolean().optional(),
}).refine((b) => Object.keys(b).length > 0, 'Nothing to update');

export default async function pushRoutes(app: FastifyInstance) {
  app.get('/push/vapid-public-key', async (req) => {
    req.requireAuth();
    return { publicKey: getVapidPublicKey() };
  });

  app.post('/push/subscribe', async (req, reply) => {
    req.requireRole('viewer');
    const body = subscribeInput.parse(req.body);
    await req.db((q) => q.exec(
      `INSERT INTO push_subscriptions (org_id, user_id, endpoint, p256dh, auth_key)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (endpoint) DO UPDATE SET
         org_id = excluded.org_id, user_id = excluded.user_id,
         p256dh = excluded.p256dh, auth_key = excluded.auth_key`,
      [req.ctx.orgId, req.ctx.userId, body.endpoint, body.keys.p256dh, body.keys.auth],
    ));
    reply.code(201);
    return { ok: true };
  });

  app.post('/push/unsubscribe', async (req) => {
    req.requireRole('viewer');
    const { endpoint } = z.object({ endpoint: z.string().trim().min(1) }).parse(req.body);
    await req.db((q) => q.exec(
      `DELETE FROM push_subscriptions WHERE endpoint = $1 AND org_id = $2 AND user_id = $3`,
      [endpoint, req.ctx.orgId, req.ctx.userId],
    ));
    return { ok: true };
  });

  // One set of toggles per user per org, not per device — see
  // 075_push_notifications.sql's own header for why preferences live on
  // the subscription row anyway. bool_or across however many devices
  // this user has subscribed from here, so the Settings page shows "on"
  // the moment any one of them is.
  app.get('/push/preferences', async (req) => {
    req.requireRole('viewer');
    const row = await req.db((q) => q.one<{
      subscribed: boolean; notify_new_lead: boolean; notify_high_value_lead: boolean; notify_approval_pending: boolean;
    }>(
      `SELECT count(*) > 0 AS subscribed,
              coalesce(bool_or(notify_new_lead), true) AS notify_new_lead,
              coalesce(bool_or(notify_high_value_lead), true) AS notify_high_value_lead,
              coalesce(bool_or(notify_approval_pending), true) AS notify_approval_pending
         FROM push_subscriptions WHERE org_id = $1 AND user_id = $2`,
      [req.ctx.orgId, req.ctx.userId],
    ));
    return row;
  });

  app.patch('/push/preferences', async (req) => {
    req.requireRole('viewer');
    const body = preferencesInput.parse(req.body);
    const updated = await req.db((q) => q.rows(
      `UPDATE push_subscriptions SET
         notify_new_lead = coalesce($3, notify_new_lead),
         notify_high_value_lead = coalesce($4, notify_high_value_lead),
         notify_approval_pending = coalesce($5, notify_approval_pending)
       WHERE org_id = $1 AND user_id = $2
       RETURNING id`,
      [req.ctx.orgId, req.ctx.userId, body.notify_new_lead ?? null, body.notify_high_value_lead ?? null, body.notify_approval_pending ?? null],
    ));
    if (updated.length === 0) {
      throw new HttpError(404, 'Enable push notifications on this device first', 'not_subscribed');
    }
    return { ok: true };
  });
}
