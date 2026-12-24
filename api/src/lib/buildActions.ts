/**
 * Venturelyx :: Build module — daily cycle and Approval Inbox execution.
 * Design record: docs/specs/build-module.md. Schema: db/migrations/
 * 061_build_module.sql.
 *
 * Two halves:
 *   - runDailyCycleForOrg(): the nightly sweep. Five signal sources become
 *     proposed build_actions rows, each with the reason it was proposed.
 *     Dedup'd against any still-open proposal for the same thing via
 *     build_actions' own partial unique index (org_id, dedupe_key) WHERE
 *     status IN ('proposed','snoozed') — caught here as a plain pre-check
 *     query, not a thrown constraint violation, so a normal re-run is
 *     silent rather than noisy.
 *   - executeBuildAction() / rejectBuildAction(): what Approve/Reject in
 *     the Approval Inbox actually do, per kind. Both are also called by
 *     routes/build.ts — this file has no Fastify dependency of its own so
 *     it can be imported by scripts/buildDailyCycle.ts too.
 */
import { HttpError } from '../plugins/context.js';
import type { Querier } from './db.js';
import { logTimeline } from './timeline.js';
import { sendEmail } from './email.js';
import { buildActionEmail, buildDigestEmail } from './emailTemplates.js';
import { sendPushToOrgUsers } from './webPush.js';
import { resolveAIContext, completeAI, logAiUsage } from './ai.js';
import { buildFollowupPrompt, buildReviewResponsePrompt } from '../routes/ai.js';
import { sendReviewRequest, defaultDraft } from '../routes/reviews.js';

export type BuildActionKind = 'lead_followup' | 'review_request' | 'review_reply' | 'deal_followup' | 'growth_scan_fix';

const MAX_NEW_PER_KIND = 5;

interface Candidate {
  entityType: string;
  entityId: string;
  reason: string;
  channel: 'email' | 'sms' | null;
  draftSubject: string | null;
  draftBody: string | null;
}

async function proposeIfNew(
  q: Querier, orgId: string, kind: BuildActionKind, c: Candidate,
): Promise<boolean> {
  const dedupeKey = `${kind}:${c.entityId}`;
  const exists = await q.one<{ id: string }>(
    `SELECT id FROM build_actions
      WHERE org_id = $1 AND dedupe_key = $2 AND status IN ('proposed', 'snoozed')`,
    [orgId, dedupeKey],
  );
  if (exists) return false;

  await q.exec(
    `INSERT INTO build_actions
       (org_id, kind, entity_type, entity_id, reason, channel, draft_subject, draft_body, dedupe_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [orgId, kind, c.entityType, c.entityId, c.reason, c.channel, c.draftSubject, c.draftBody, dedupeKey],
  );
  return true;
}

async function partyChannel(q: Querier, partyId: string): Promise<{ channel: 'email' | 'sms'; to: string } | null> {
  const contact = await q.one<{ email: string | null; phone: string | null }>(
    `SELECT
        (SELECT value FROM party_contacts WHERE party_id = $1 AND channel = 'email' ORDER BY is_primary DESC LIMIT 1) AS email,
        (SELECT value FROM party_contacts WHERE party_id = $1 AND channel = 'phone' ORDER BY is_primary DESC LIMIT 1) AS phone`,
    [partyId],
  );
  if (contact?.email) return { channel: 'email', to: contact.email };
  if (contact?.phone) return { channel: 'sms', to: contact.phone };
  return null;
}

/** Runs the full daily cycle for one org. Call within withTenant({orgId,...}) —
 *  every query here relies on RLS/app.current_org() the same as a normal
 *  request does. Returns a short summary for the caller script to log. */
export async function runDailyCycleForOrg(q: Querier, orgId: string): Promise<{ proposed: number; skippedCapped: string[] }> {
  let proposed = 0;
  const skippedCapped: string[] = [];

  const org = await q.one<{ name: string; vertical: string | null }>(
    `SELECT name, vertical FROM organizations WHERE id = app.current_org()`,
  );

  // ---- 1. Leads waiting for a reply — same definition as /operate/leads'
  // "needs attention" sort (routes/data.ts). -----------------------------
  const followupCtx = await resolveAIContext(q, orgId, 'followup_assistant');
  if (followupCtx.capExceeded) {
    skippedCapped.push('lead_followup', 'deal_followup');
  } else {
    const leads = await q.rows<{
      id: string; display_name: string; lifecycle: string; last_activity_at: string | null;
      deal_title: string | null; deal_value: string | null;
      last_reply_body: string | null; last_reply_at: string | null;
      job_title: string | null; job_status: string | null; job_scheduled_start: string | null;
    }>(
      `SELECT p.id, p.display_name, p.lifecycle, p.last_activity_at,
              d.title AS deal_title, d.value::text AS deal_value,
              lr.body AS last_reply_body, lr.occurred_at AS last_reply_at,
              wo.title AS job_title, wo.status AS job_status, wo.scheduled_start AS job_scheduled_start
         FROM parties p
    LEFT JOIN LATERAL (SELECT title, value FROM deals WHERE party_id = p.id AND status = 'open' ORDER BY created_at DESC LIMIT 1) d ON true
    LEFT JOIN LATERAL (SELECT body, occurred_at FROM timeline_events WHERE party_id = p.id AND event_type = 'grow.reply' ORDER BY occurred_at DESC LIMIT 1) lr ON true
    LEFT JOIN LATERAL (SELECT title, status, scheduled_start FROM work_orders WHERE party_id = p.id AND status NOT IN ('complete', 'cancelled') ORDER BY scheduled_start ASC NULLS LAST LIMIT 1) wo ON true
        WHERE p.is_lead AND p.deleted_at IS NULL AND p.reply_tag IS NULL
          AND EXISTS (SELECT 1 FROM timeline_events te WHERE te.party_id = p.id AND te.event_type = 'grow.reply')
        ORDER BY lr.occurred_at ASC NULLS LAST
        LIMIT ${MAX_NEW_PER_KIND}`,
    );
    for (const lead of leads) {
      const dest = await partyChannel(q, lead.id);
      if (!dest) continue;
      const { system, user } = buildFollowupPrompt(org, lead);
      const draftBody = await completeAI({
        orgId, feature: 'followup_assistant', system, messages: [{ role: 'user', content: user }],
        maxTokens: 400, providerPreference: followupCtx.providerPreference, clients: followupCtx.clients,
        modelOverride: followupCtx.modelOverride,
        onUsage: (usage) => logAiUsageFor(q, orgId, 'followup_assistant', usage),
      });
      const ok = await proposeIfNew(q, orgId, 'lead_followup', {
        entityType: 'party', entityId: lead.id,
        reason: `${lead.display_name} replied and hasn't heard back yet.`,
        channel: dest.channel, draftSubject: dest.channel === 'email' ? 'Following up' : null, draftBody,
      });
      if (ok) proposed++;
    }

    // ---- 4. Stale open deals (fixed 14-day threshold for v1). ----------
    const staleDeals = await q.rows<{
      id: string; party_id: string; title: string; value: string | null; updated_at: string;
      display_name: string; lifecycle: string; last_activity_at: string | null;
      last_reply_body: string | null; last_reply_at: string | null;
      job_title: string | null; job_status: string | null; job_scheduled_start: string | null;
    }>(
      `SELECT d.id, d.party_id, d.title, d.value::text AS value, d.updated_at,
              p.display_name, p.lifecycle, p.last_activity_at,
              lr.body AS last_reply_body, lr.occurred_at AS last_reply_at,
              wo.title AS job_title, wo.status AS job_status, wo.scheduled_start AS job_scheduled_start
         FROM deals d
         JOIN parties p ON p.id = d.party_id
    LEFT JOIN LATERAL (SELECT body, occurred_at FROM timeline_events WHERE party_id = p.id AND event_type = 'grow.reply' ORDER BY occurred_at DESC LIMIT 1) lr ON true
    LEFT JOIN LATERAL (SELECT title, status, scheduled_start FROM work_orders WHERE party_id = p.id AND status NOT IN ('complete', 'cancelled') ORDER BY scheduled_start ASC NULLS LAST LIMIT 1) wo ON true
        WHERE d.status = 'open' AND d.updated_at < now() - interval '14 days'
        ORDER BY d.updated_at ASC
        LIMIT ${MAX_NEW_PER_KIND}`,
    );
    for (const deal of staleDeals) {
      const dest = await partyChannel(q, deal.party_id);
      if (!dest) continue;
      const { system, user } = buildFollowupPrompt(org, { ...deal, deal_title: deal.title, deal_value: deal.value });
      const draftBody = await completeAI({
        orgId, feature: 'followup_assistant', system, messages: [{ role: 'user', content: user }],
        maxTokens: 400, providerPreference: followupCtx.providerPreference, clients: followupCtx.clients,
        modelOverride: followupCtx.modelOverride,
        onUsage: (usage) => logAiUsageFor(q, orgId, 'followup_assistant', usage),
      });
      const days = Math.floor((Date.now() - new Date(deal.updated_at).getTime()) / 86_400_000);
      const ok = await proposeIfNew(q, orgId, 'deal_followup', {
        entityType: 'deal', entityId: deal.id,
        reason: `"${deal.title}" (${deal.display_name}) has had no movement in ${days} days.`,
        channel: dest.channel, draftSubject: dest.channel === 'email' ? 'Checking in' : null, draftBody,
      });
      if (ok) proposed++;
    }
  }

  // ---- 2. Completed jobs with no review request — same query as the
  // "N completed jobs with no review request" Next Best Action. ---------
  const jobs = await q.rows<{ id: string; party_id: string; display_name: string; first_name: string | null }>(
    `SELECT wo.id, wo.party_id, p.display_name, p.first_name
       FROM work_orders wo
       JOIN parties p ON p.id = wo.party_id
      WHERE wo.status = 'complete' AND p.last_review_request_at IS NULL
      ORDER BY wo.updated_at ASC
      LIMIT ${MAX_NEW_PER_KIND}`,
  );
  for (const job of jobs) {
    const dest = await partyChannel(q, job.party_id);
    if (!dest) continue;
    const draft = defaultDraft(job.first_name ?? job.display_name, org?.name ?? 'us');
    const ok = await proposeIfNew(q, orgId, 'review_request', {
      entityType: 'party', entityId: job.party_id,
      reason: `${job.display_name}'s job is complete and they've never been asked for a review.`,
      channel: dest.channel, draftSubject: dest.channel === 'email' ? draft.subject : null, draftBody: draft.message,
    });
    if (ok) proposed++;
  }

  // ---- 3. Reviews without a reply. --------------------------------------
  const reviewRespCtx = await resolveAIContext(q, orgId, 'review_response');
  if (reviewRespCtx.capExceeded) {
    skippedCapped.push('review_reply');
  } else {
    const unanswered = await q.rows<{ id: string; author_name: string; rating: number; body: string | null }>(
      `SELECT id, author_name, rating, body FROM reviews WHERE response_status = 'none' ORDER BY reviewed_at ASC LIMIT ${MAX_NEW_PER_KIND}`,
    );
    for (const review of unanswered) {
      const system = buildReviewResponsePrompt(org);
      const user = `Reviewer: ${review.author_name} (${review.rating}/5 stars)\nReview: "${review.body ?? '(no text)'}"`;
      const draftBody = await completeAI({
        orgId, feature: 'review_response', system, messages: [{ role: 'user', content: user }],
        maxTokens: 500, providerPreference: reviewRespCtx.providerPreference, clients: reviewRespCtx.clients,
        modelOverride: reviewRespCtx.modelOverride,
        onUsage: (usage) => logAiUsageFor(q, orgId, 'review_response', usage),
      });
      const ok = await proposeIfNew(q, orgId, 'review_reply', {
        entityType: 'review', entityId: review.id,
        reason: `${review.author_name} left a ${review.rating}★ review with no reply yet.`,
        channel: null, draftSubject: null, draftBody,
      });
      if (ok) proposed++;
    }
  }

  // ---- 5. Open Growth Scan opportunities — no AI draft, the opportunity's
  // own rationale is the draft. ------------------------------------------
  const opportunities = await q.rows<{ id: string; title: string; rationale: string | null }>(
    `SELECT id, title, rationale FROM growth_opportunities WHERE status = 'open' ORDER BY score DESC NULLS LAST LIMIT ${MAX_NEW_PER_KIND}`,
  );
  for (const opp of opportunities) {
    const ok = await proposeIfNew(q, orgId, 'growth_scan_fix', {
      entityType: 'growth_opportunity', entityId: opp.id,
      reason: opp.title,
      channel: null, draftSubject: null, draftBody: opp.rationale,
    });
    if (ok) proposed++;
  }

  return { proposed, skippedCapped: [...new Set(skippedCapped)] };
}

async function logAiUsageFor(
  q: Querier, orgId: string, feature: 'followup_assistant' | 'review_response',
  usage: { provider: 'anthropic' | 'openai'; model: string; approxTokens: number },
): Promise<void> {
  await logAiUsage(q, { orgId, feature, ...usage });
}

export interface BuildActionRow {
  id: string; org_id: string; kind: BuildActionKind; entity_type: string; entity_id: string;
  channel: 'email' | 'sms' | null; draft_subject: string | null; draft_body: string | null;
}

/** Approve: execute the action for its kind, then the caller marks it
 *  sent/approved. Throws HttpError on anything that should block the
 *  approve (missing contact, review-request cooldown, etc.) — the route
 *  surfaces that directly rather than silently marking it sent. */
/** Executes the action for its kind. For an sms-channel action nothing is
 *  sent here (see routes/build.ts's sms-opened route) — the returned
 *  smsTo is the phone number the caller builds an sms: link from, since
 *  build_actions itself stores no contact info, only entity_id. */
export async function executeBuildAction(
  q: Querier, action: BuildActionRow, actorUserId: string, actorLabel: string | null,
): Promise<{ smsTo: string | null }> {
  let smsTo: string | null = null;

  switch (action.kind) {
    case 'lead_followup':
    case 'deal_followup': {
      const party = await q.one<{ id: string; email: string | null; phone: string | null }>(
        action.kind === 'lead_followup'
          ? `SELECT p.id,
               (SELECT value FROM party_contacts WHERE party_id = p.id AND channel = 'email' ORDER BY is_primary DESC LIMIT 1) AS email,
               (SELECT value FROM party_contacts WHERE party_id = p.id AND channel = 'phone' ORDER BY is_primary DESC LIMIT 1) AS phone
             FROM parties p WHERE p.id = $1`
          : `SELECT p.id,
               (SELECT value FROM party_contacts WHERE party_id = p.id AND channel = 'email' ORDER BY is_primary DESC LIMIT 1) AS email,
               (SELECT value FROM party_contacts WHERE party_id = p.id AND channel = 'phone' ORDER BY is_primary DESC LIMIT 1) AS phone
             FROM deals d JOIN parties p ON p.id = d.party_id WHERE d.id = $1`,
        [action.entity_id],
      );
      if (action.channel === 'email') {
        if (!party?.email) throw new HttpError(400, 'This contact has no email on file anymore.', 'invalid_input');
        const { subject, html, text } = buildActionEmail({
          subject: action.draft_subject ?? 'Following up', body: action.draft_body ?? '',
        });
        await sendEmail(q, { to: party.email, subject, html, text, template: 'build_action', orgId: action.org_id });
        await logTimeline(q, {
          orgId: action.org_id, partyId: party.id, module: 'build', eventType: 'build.action.sent',
          title: 'Build sent a follow-up email', actorUserId, actorLabel,
        });
      } else {
        if (!party?.phone) throw new HttpError(400, 'This contact has no phone number on file anymore.', 'invalid_input');
        smsTo = party.phone;
      }
      break;
    }
    case 'review_request': {
      // sendReviewRequest handles both channels itself — the cooldown
      // check and the last_review_request_at/timeline bookkeeping must
      // run for sms too, same as the manual "Ask for a review" drawer.
      if (action.channel === 'sms') {
        const contact = await q.one<{ phone: string | null }>(
          `SELECT value AS phone FROM party_contacts WHERE party_id = $1 AND channel = 'phone' ORDER BY is_primary DESC LIMIT 1`,
          [action.entity_id],
        );
        smsTo = contact?.phone ?? null;
      }
      await sendReviewRequest(q, action.org_id, {
        partyId: action.entity_id, channel: action.channel ?? 'email',
        subject: action.draft_subject ?? undefined, message: action.draft_body ?? undefined,
        actorUserId, actorLabel,
      });
      break;
    }
    case 'review_reply': {
      const review = await q.one<{ id: string }>(
        `UPDATE reviews SET response_body = $2, response_status = 'published', responded_at = now(), responded_by = $3
          WHERE id = $1 RETURNING id`,
        [action.entity_id, action.draft_body ?? '', actorUserId],
      );
      if (!review) throw new HttpError(404, 'Review not found', 'not_found');
      break;
    }
    case 'growth_scan_fix': {
      await q.exec(`UPDATE growth_opportunities SET status = 'accepted', updated_at = now() WHERE id = $1`, [action.entity_id]);
      break;
    }
  }

  return { smsTo };
}

export async function rejectBuildAction(q: Querier, action: BuildActionRow): Promise<void> {
  if (action.kind === 'growth_scan_fix') {
    await q.exec(`UPDATE growth_opportunities SET status = 'dismissed', updated_at = now() WHERE id = $1`, [action.entity_id]);
  }
}

/** Morning digest — "N actions waiting", once per org per calendar day.
 *  Returns whether it sent, for the caller script's own logging. */
export async function sendMorningDigestIfNeeded(q: Querier, orgId: string, appBaseUrl: string): Promise<boolean> {
  const today = new Date().toISOString().slice(0, 10);
  const org = await q.one<{ settings: Record<string, unknown> | null }>(
    `SELECT settings FROM organizations WHERE id = app.current_org()`,
  );
  if ((org?.settings?.build_digest_last_sent_date as string | undefined) === today) return false;

  const { count } = (await q.one<{ count: number }>(
    `SELECT count(*)::int AS count FROM build_actions WHERE status = 'proposed'`,
  )) ?? { count: 0 };
  if (count === 0) return false;

  const owners = await q.rows<{ email: string }>(
    `SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.org_id = app.current_org() AND m.role = 'owner' AND m.accepted_at IS NOT NULL`,
  );
  if (owners.length === 0) return false;

  const { subject, html, text } = buildDigestEmail(count, `${appBaseUrl}/build`);
  for (const owner of owners) {
    await sendEmail(q, { to: owner.email, subject, html, text, template: 'build_digest', orgId });
  }
  await sendPushToOrgUsers(orgId, 'approval_pending', {
    title: 'Approval Inbox',
    body: count === 1 ? '1 action is waiting for your approval.' : `${count} actions are waiting for your approval.`,
    url: `${appBaseUrl}/build`,
  });

  await q.exec(
    `UPDATE organizations SET settings = jsonb_set(coalesce(settings,'{}'::jsonb), '{build_digest_last_sent_date}', to_jsonb($2::text))
      WHERE id = $1`,
    [orgId, today],
  );
  return true;
}
