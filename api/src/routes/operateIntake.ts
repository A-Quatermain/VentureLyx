/**
 * Venturelyx :: Operate lead intake — server-to-server, no session.
 *
 * POST /v1/operate/intake is the one route in this app authenticated by a
 * Bearer key instead of the session cookie every other route uses. It's
 * meant to be called directly from an org's own existing website backend
 * (its lead form stays exactly as it is today — this is what that
 * backend forwards submissions to, instead of its own database), so it
 * runs before contextPlugin's session/org resolution is relevant and
 * never touches req.ctx/req.db() — org identity comes entirely from
 * which key authenticated the request, resolved via withPlatform (the
 * key's own org is unknown until the hash lookup succeeds).
 *
 * The actual lead-creation logic lives in lib/leadIntake.ts's
 * recordLeadSubmission() — shared with routes/publicForms.ts's hosted
 * forms (Part 1 of the 2026-12-24 brief), since both are "a website
 * submission becomes a lead" with the exact same downstream behavior
 * (dedup, alert, Meta CAPI event, auto-reply). This file's own job is
 * just the bearer-key auth, its own rate limit, and the module check.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { withPlatform } from '../lib/db.js';
import { recordLeadSubmission, touchIntakeKeyUsage } from '../lib/leadIntake.js';
import { HttpError } from '../plugins/context.js';
import { checkRateLimit } from '../lib/redis.js';
import { isModuleEnabled } from '../lib/moduleAccess.js';

export const hashIntakeKey = (key: string) => createHash('sha256').update(key).digest('hex');

const intakeInput = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().toLowerCase().email().max(320),
  phone: z.string().trim().max(40).optional(),
  reference: z.string().trim().min(1).max(100),
  stage: z.string().trim().max(50).optional(),
  // Structured high-value-lead fields (backward compatible — an org
  // whose website form never sends these keeps working exactly as
  // before; resolveBudget() also tries to pull `budget` out of free
  // text inside `details` when this is absent, see lib/budgetParser.ts).
  company: z.string().trim().max(200).optional(),
  budget: z.union([
    z.string().trim().max(200),
    z.object({ min: z.number().nonnegative(), max: z.number().nonnegative().nullable().optional() }),
  ]).optional(),
  timeline: z.string().trim().max(200).optional(),
  // Dedup key with the org's own browser Meta Pixel, when it has one —
  // see docs/help's Meta Pixel article. A caller with no pixel of its
  // own just omits this; sendOrgMetaEvent always gets *a* value either way.
  eventId: z.string().trim().max(200).optional(),
  details: z.record(z.string(), z.unknown()).optional(),
  // Optional honeypot: a hidden field the org's own website form can wire
  // up (invisible to a real visitor, irresistible to a bot that fills in
  // every field). A non-empty value here only suppresses the auto-reply
  // (docs/specs/speed-to-lead.md) — the lead itself still gets created,
  // since silently dropping a real submission on a false positive is a
  // worse failure mode than one unwanted auto-reply.
  honeypot: z.string().trim().max(200).optional(),
}).refine(
  (body) => !body.details || JSON.stringify(body.details).length <= 8192,
  { message: 'details must be 8KB or smaller', path: ['details'] },
);

interface IntakeKeyRow {
  id: string;
  org_id: string;
  revoked_at: string | null;
}

export default async function operateIntakeRoutes(app: FastifyInstance) {
  app.post('/operate/intake', {
    config: { rateLimit: false }, // the Redis per-key limiter below replaces the global in-memory one for this route
  }, async (req, reply) => {
    const auth = req.headers.authorization;
    const rawKey = auth?.startsWith('Bearer ') ? auth.slice('Bearer '.length).trim() : null;
    if (!rawKey) {
      throw new HttpError(401, 'Missing or malformed Authorization header', 'missing_key');
    }

    const keyHash = hashIntakeKey(rawKey);
    const keyRow = await withPlatform((q) =>
      q.one<IntakeKeyRow>(`SELECT id, org_id, revoked_at FROM operate_intake_keys WHERE key_hash = $1`, [keyHash]),
    );
    // Same response for "no such key" and "revoked" — distinguishable in
    // our own logs (by key_prefix, never the raw key), never to the caller.
    if (!keyRow || keyRow.revoked_at) {
      throw new HttpError(401, 'Invalid or revoked key', 'invalid_key');
    }

    const allowed = await checkRateLimit(`intake:${keyRow.id}`, 60, 60);
    if (!allowed) {
      throw new HttpError(429, 'Rate limit exceeded — 60 requests per minute per key', 'rate_limited');
    }

    const body = intakeInput.parse(req.body);
    const orgId = keyRow.org_id;

    // This route runs entirely on the bearer-key path (see the file
    // header) — never through contextPlugin's requireAuth/moduleGate, so
    // the operate check has to happen here. An org whose Operate module
    // got turned off keeps its intake key but the key stops accepting
    // leads, same as every other Operate surface.
    const org = await withPlatform((q) =>
      q.one<{ modules: Record<string, boolean> | null; settings: Record<string, unknown> | null }>(
        `SELECT modules, settings FROM organizations WHERE id = $1`, [orgId],
      ),
    );
    if (!isModuleEnabled(org?.modules, 'operate', false)) {
      throw new HttpError(403, 'The operate module is turned off for this business.', 'module_disabled');
    }

    await withPlatform((q) => touchIntakeKeyUsage(q, keyRow.id));

    const highValueThreshold = org?.settings?.high_value_budget_threshold as number | undefined;
    const result = await recordLeadSubmission(orgId, highValueThreshold, {
      name: body.name, email: body.email, phone: body.phone, reference: body.reference,
      stage: body.stage, company: body.company, budget: body.budget, timeline: body.timeline,
      eventId: body.eventId, details: body.details, honeypot: body.honeypot,
      source: 'Website intake',
    }, (err, context) => req.log.error({ err }, context));

    reply.status(result.created ? 201 : 200);
    return { ok: true, party_id: result.partyId, deal_id: result.dealId };
  });
}
