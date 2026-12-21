/**
 * Venturelyx :: Reviews & Reputation.
 *
 * No automated review source is connected yet — reviews.source defaults to
 * 'manual' (an owner typing one in), same posture as the schema comment in
 * 007_reviews.sql. Role grades follow OPERATE-SPEC.md's ground rules:
 * reading is viewer, creating/editing is staff.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit } from '../lib/auth.js';
import { HttpError, requireProvisioned } from '../plugins/context.js';
import { moduleGate } from '../lib/moduleAccess.js';
import { sendEmail } from '../lib/email.js';
import { reviewRequestEmail } from '../lib/emailTemplates.js';
import { logTimeline } from '../lib/timeline.js';
import type { Querier } from '../lib/db.js';

export const REVIEW_REQUEST_COOLDOWN_DAYS = 90;

// Exported for lib/buildActions.ts (Build module daily cycle) — its
// review_request drafts use the exact same non-AI template the manual
// "Ask for a review" drawer does, rather than spending AI budget
// duplicating it.
export function defaultDraft(firstName: string, businessName: string): { subject: string; message: string } {
  return {
    subject: `A quick favor, ${firstName}?`,
    message: `Hi ${firstName}, thanks for choosing ${businessName}! If you have a minute, we'd really appreciate a quick review — it helps other folks find us.`,
  };
}

const REVIEW_FIELDS = `id, source, author_name, rating, body, reviewed_at,
  response_body, response_status, responded_at`;

const reviewInput = z.object({
  source: z.enum(['manual', 'google', 'facebook', 'yelp']).default('manual'),
  author_name: z.string().trim().min(1).max(200),
  rating: z.number().int().min(1).max(5),
  body: z.string().nullable().optional(),
  reviewed_at: z.string().datetime().nullable().optional(),
});

export default async function reviewsRoutes(app: FastifyInstance) {
  // A pre-payment org is locked out entirely, reads included — see
  // plugins/context.ts's requireProvisioned. Every route below is also
  // Reviews-scoped; this file's registration is the module boundary for
  // that separate, narrower concern. moduleGate now blocks reads too —
  // an org with reviews missing/false from organizations.modules can't
  // see this file's data at all, not just write to it.
  app.addHook('preHandler', requireProvisioned);
  app.addHook('preHandler', moduleGate('reviews', false));

  app.get('/reviews', async (req) => {
    req.requireRole('viewer');
    return req.db((q) =>
      q.rows(`SELECT ${REVIEW_FIELDS} FROM reviews ORDER BY reviewed_at DESC LIMIT 200`),
    );
  });

  app.post('/reviews', async (req) => {
    req.requireRole('staff');
    const sess = req.requireAuth();
    const body = reviewInput.parse(req.body);

    return req.db(async (q) => {
      const review = await q.one(
        `INSERT INTO reviews (org_id, source, author_name, rating, body, reviewed_at)
         VALUES (app.current_org(), $1,$2,$3,$4, COALESCE($5::timestamptz, now()))
         RETURNING ${REVIEW_FIELDS}`,
        [body.source, body.author_name, body.rating, body.body ?? null, body.reviewed_at ?? null],
      );
      const r = review as { id: string };
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'reviews.create',
        entityType: 'reviews', entityId: r.id, ip: req.ip,
      });
      return review;
    });
  });

  // Saves an AI-drafted (or hand-written) reply. response_status is
  // 'drafted' (saved, not yet posted anywhere real) or 'published' (the
  // owner has posted it on the actual review platform themselves — there's
  // no API integration to post it for them yet, so this just records that
  // it happened).
  app.patch('/reviews/:id', async (req) => {
    req.requireRole('staff');
    const sess = req.requireAuth();
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z.object({
      response_body: z.string().min(1),
      response_status: z.enum(['drafted', 'published']),
    }).parse(req.body);

    return req.db(async (q) => {
      const review = await q.one(
        `UPDATE reviews
            SET response_body = $2, response_status = $3,
                responded_at = now(), responded_by = $4
          WHERE id = $1
        RETURNING ${REVIEW_FIELDS}`,
        [id, body.response_body, body.response_status, sess.user_id],
      );
      if (!review) throw new HttpError(404, 'Review not found', 'not_found');
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'reviews.respond',
        entityType: 'reviews', entityId: id, ip: req.ip, diff: body,
      });
      return review;
    });
  });

  // ---- "Ask for a review" (phase 1) ----------------------------------------
  // Operates on a party (Operate's entity), not a review row, so this also
  // needs Operate's own module gate — see lib/moduleAccess.ts's own comment
  // on carrying more than one gate per route.
  app.get('/reviews/request-draft/:partyId', { preHandler: moduleGate('operate', false) }, async (req) => {
    req.requireRole('viewer');
    const { partyId } = z.object({ partyId: z.string().uuid() }).parse(req.params);

    return req.db(async (q) => {
      const org = await q.one<{ name: string; settings: Record<string, unknown> | null }>(
        `SELECT name, settings FROM organizations WHERE id = app.current_org()`,
      );
      const reviewUrl = (org?.settings?.google_review_url as string | undefined) ?? null;

      const party = await q.one<{
        first_name: string | null; display_name: string; last_review_request_at: string | null;
      }>(
        `SELECT first_name, display_name, last_review_request_at FROM parties WHERE id = $1 AND deleted_at IS NULL`,
        [partyId],
      );
      if (!party) throw new HttpError(404, 'Customer not found', 'not_found');

      const contacts = await q.one<{ email: string | null; phone: string | null }>(
        `SELECT
            (SELECT value FROM party_contacts WHERE party_id = $1 AND channel = 'email' ORDER BY is_primary DESC LIMIT 1) AS email,
            (SELECT value FROM party_contacts WHERE party_id = $1 AND channel = 'phone' ORDER BY is_primary DESC LIMIT 1) AS phone`,
        [partyId],
      );

      let eligible = true;
      let reason: string | null = null;
      let nextEligibleAt: string | null = null;
      if (!reviewUrl) {
        eligible = false;
        reason = 'no_review_link';
      } else if (party.last_review_request_at) {
        const next = new Date(party.last_review_request_at);
        next.setDate(next.getDate() + REVIEW_REQUEST_COOLDOWN_DAYS);
        if (next > new Date()) {
          eligible = false;
          reason = 'cooldown';
          nextEligibleAt = next.toISOString();
        }
      }

      const firstName = party.first_name ?? party.display_name;
      const draft = defaultDraft(firstName, org?.name ?? 'us');
      return {
        eligible, reason, nextEligibleAt,
        reviewUrl, email: contacts?.email ?? null, phone: contacts?.phone ?? null,
        subject: draft.subject, message: draft.message,
      };
    });
  });

  const reviewRequestInput = z.object({
    partyId: z.string().uuid(),
    channel: z.enum(['email', 'sms']),
    subject: z.string().trim().min(1).max(200).optional(),
    message: z.string().trim().min(1).max(4000).optional(),
  });

  app.post('/reviews/request', { preHandler: moduleGate('operate', false) }, async (req) => {
    req.requireRole('staff');
    const sess = req.requireAuth();
    const body = reviewRequestInput.parse(req.body);

    return req.db(async (q) => sendReviewRequest(q, req.ctx.orgId!, {
      partyId: body.partyId, channel: body.channel, subject: body.subject, message: body.message,
      actorUserId: sess.user_id, actorLabel: sess.full_name,
    }));
  });
}

/**
 * The actual "Ask for a review" send — cooldown check, the send/hand-off
 * itself, the party/timeline update. Exported so lib/buildActions.ts's
 * Build-module Approval Inbox is a second caller of this, not a second
 * implementation of it: approving a review_request action there must keep
 * the 90-day cooldown and last_review_request_at bookkeeping exactly in
 * sync with the manual drawer above, or the two could clear each other's
 * cooldown incorrectly.
 */
export async function sendReviewRequest(
  q: Querier, orgId: string,
  input: {
    partyId: string; channel: 'email' | 'sms'; subject?: string; message?: string;
    actorUserId: string | null; actorLabel: string | null;
  },
): Promise<{ ok: true }> {
  const org = await q.one<{ settings: Record<string, unknown> | null }>(
    `SELECT settings FROM organizations WHERE id = app.current_org()`,
  );
  const reviewUrl = (org?.settings?.google_review_url as string | undefined) ?? null;
  if (!reviewUrl) throw new HttpError(400, 'No Google review link is set up — add one in Settings first.', 'invalid_input');

  const party = await q.one<{ last_review_request_at: string | null }>(
    `SELECT last_review_request_at FROM parties WHERE id = $1 AND deleted_at IS NULL`,
    [input.partyId],
  );
  if (!party) throw new HttpError(404, 'Customer not found', 'not_found');
  if (party.last_review_request_at) {
    const next = new Date(party.last_review_request_at);
    next.setDate(next.getDate() + REVIEW_REQUEST_COOLDOWN_DAYS);
    if (next > new Date()) {
      throw new HttpError(409, `Already asked this customer — next eligible ${next.toLocaleDateString()}.`, 'cooldown');
    }
  }

  if (input.channel === 'email') {
    if (!input.subject || !input.message) {
      throw new HttpError(400, 'Subject and message are required to send an email.', 'invalid_input');
    }
    const contact = await q.one<{ email: string | null }>(
      `SELECT value AS email FROM party_contacts WHERE party_id = $1 AND channel = 'email' ORDER BY is_primary DESC LIMIT 1`,
      [input.partyId],
    );
    if (!contact?.email) throw new HttpError(400, 'This customer has no email on file.', 'invalid_input');

    const { subject, html, text } = reviewRequestEmail({ reviewUrl, subject: input.subject, message: input.message });
    await sendEmail(q, { to: contact.email, subject, html, text, template: 'review_request', orgId });
  } else {
    const contact = await q.one<{ phone: string | null }>(
      `SELECT value AS phone FROM party_contacts WHERE party_id = $1 AND channel = 'phone' ORDER BY is_primary DESC LIMIT 1`,
      [input.partyId],
    );
    if (!contact?.phone) throw new HttpError(400, 'This customer has no phone number on file.', 'invalid_input');
    // The platform sends nothing here — same posture as the lead
    // sms: flow (routes/operate.ts's sms-draft-opened): the owner's own
    // phone already opened its Messages app before this call lands,
    // this just records that it happened.
  }

  await q.exec(`UPDATE parties SET last_review_request_at = now() WHERE id = $1`, [input.partyId]);
  await logTimeline(q, {
    orgId, partyId: input.partyId, module: 'reviews', eventType: 'review.requested',
    title: input.channel === 'email' ? 'Asked for a review by email' : 'Asked for a review by text',
    actorUserId: input.actorUserId, actorLabel: input.actorLabel,
  });
  return { ok: true };
}
