/**
 * Venturelyx :: shared lead-submission core.
 *
 * Extracted from routes/operateIntake.ts (Part 1 of the 2026-12-24 brief
 * needs the exact same path for hosted-form submissions — "Submissions
 * create leads through the same path as /v1/operate/intake" is this
 * file: both routes/operateIntake.ts's bearer-key callers and
 * routes/publicForms.ts's hosted-form submissions call the one function
 * below, each keeping its own auth/rate-limit/spam wrapper).
 *
 * Dedup is still UNIQUE(org_id, reference) on operate_intake_log — see
 * that file's original header comment for the exact guarantee and its one
 * known narrow race, both unchanged by this extraction.
 */
import { randomUUID } from 'node:crypto';
import { withTenant, type Querier } from './db.js';
import { findOrCreateParty, getOrCreateDefaultPipeline } from './growPromote.js';
import { logTimeline } from './timeline.js';
import { HttpError } from '../plugins/context.js';
import { sendInstantLeadAlert } from './leadAlert.js';
import { maybeSendAutoReply } from './leadAutoReply.js';
import { resolveBudget, type StructuredBudgetInput } from './budgetParser.js';
import { sendOrgMetaEvent } from './metaCapi.js';

// Exported so lib/leadForms.ts can refuse a custom field key that would
// collide with one of these — such a field's value would otherwise be
// silently stripped by the delete loop a few lines below, exactly as
// routes/operateIntake.ts's own `details` payload always has been.
export const RESERVED_DETAIL_KEYS = new Set(['name', 'email', 'phone', 'reference', 'stage', 'company', 'budget', 'timeline']);

export interface LeadSubmissionInput {
  name: string;
  email: string;
  phone?: string;
  reference: string;
  stage?: string;
  company?: string;
  budget?: StructuredBudgetInput;
  timeline?: string;
  eventId?: string;
  details?: Record<string, unknown>;
  honeypot?: string;
  /** Shown in the owner's instant-lead-alert email and the deal title,
   *  e.g. 'Website intake' or 'Lead form: Contact us'. */
  source: string;
  /** Free-text message to show in the instant-lead-alert email —
   *  operateIntake.ts's own stringified-details fallback when absent. */
  alertMessage?: string | null;
  /** Traces a hosted-form submission back to its form — null for
   *  bearer-key (routes/operateIntake.ts) submissions, which have no
   *  lead_forms row at all. */
  formId?: string | null;
}

export interface LeadSubmissionResult {
  partyId: string;
  dealId: string | null;
  created: boolean;
}

export async function recordLeadSubmission(
  orgId: string,
  highValueThreshold: number | undefined,
  input: LeadSubmissionInput,
  onError?: (err: unknown, context: string) => void,
): Promise<LeadSubmissionResult> {
  const budget = resolveBudget(input.budget, input.details);
  // "high-value if the range's lower bound >= the threshold" — the
  // spec's own ITLocalBiz example ($10k threshold, $3k-$50k ranges).
  const isHighValue = budget != null && highValueThreshold != null && budget.min >= highValueThreshold;
  const eventId = input.eventId ?? randomUUID();

  const result = await withTenant({ orgId, userId: null, isStaff: false }, async (q) => {
    const existing = await q.one<{ party_id: string; deal_id: string | null }>(
      `SELECT party_id, deal_id FROM operate_intake_log WHERE org_id = $1 AND reference = $2`,
      [orgId, input.reference],
    );
    if (existing) {
      return { partyId: existing.party_id, dealId: existing.deal_id, created: false };
    }

    const party = await findOrCreateParty(q, input.email, input.name);

    if (input.phone) {
      await q.exec(
        `INSERT INTO party_contacts (org_id, party_id, channel, value, is_primary)
         VALUES (app.current_org(), $1, 'phone', $2, false)
         ON CONFLICT (org_id, party_id, channel, value) DO NOTHING`,
        [party.id, input.phone],
      );
    }

    // Explicit top-level fields always win: strip anything in `details`
    // that collides with a first-class field name before merging, so a
    // stray details.email can never contradict the real party_contacts
    // row created above. Merged (not overwritten) onto any existing
    // custom data — a submission from an already-known party must not
    // erase whatever's already there.
    const cleanDetails = { ...(input.details ?? {}) };
    for (const key of RESERVED_DETAIL_KEYS) delete cleanDetails[key];
    if (input.timeline) cleanDetails.timeline = input.timeline;

    await q.exec(
      `UPDATE parties SET
          custom = custom || $2::jsonb, is_lead = true, last_activity_at = now(),
          company_name = COALESCE($3, company_name),
          budget_min = COALESCE($4, budget_min),
          budget_max = COALESCE($5, budget_max),
          is_high_value = CASE WHEN $4::numeric IS NOT NULL THEN $6 ELSE is_high_value END
        WHERE id = $1`,
      [party.id, JSON.stringify(cleanDetails), input.company ?? null, budget?.min ?? null, budget?.max ?? null, isHighValue],
    );

    const pipeline = await getOrCreateDefaultPipeline(q);
    const stageKeys = new Set(pipeline.stages.map((s) => s.key));
    if (input.stage && !stageKeys.has(input.stage)) {
      throw new HttpError(400, `Unknown stage "${input.stage}" for this org's pipeline`, 'unknown_stage');
    }
    const stage = input.stage ?? pipeline.stages[0]?.key ?? 'new';

    const deal = await q.one<{ id: string }>(
      `INSERT INTO deals (org_id, pipeline_id, party_id, title, stage, status)
       VALUES (app.current_org(), $1, $2, $3, $4, 'open')
       RETURNING id`,
      [pipeline.id, party.id, `${input.name} — ${input.source}`, stage],
    );

    await logTimeline(q, {
      orgId, partyId: party.id, eventType: 'intake.received', module: 'operate',
      title: `New lead via ${input.source} (ref ${input.reference})`,
      // The visitor's own words — otherwise they'd exist only in the alert
      // email, and be lost whenever that's off or fails to send.
      body: input.alertMessage ?? null,
      actorType: 'system', entityType: 'deal', entityId: deal!.id,
      payload: { reference: input.reference, stage, formId: input.formId ?? null },
    });

    try {
      await q.exec(
        `INSERT INTO operate_intake_log (org_id, reference, party_id, deal_id, form_id)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (org_id, reference) DO NOTHING`,
        [orgId, input.reference, party.id, deal!.id, input.formId ?? null],
      );
    } catch {
      // Belt-and-suspenders only — the SELECT above already covers the
      // normal retry path; this catch just keeps a true race from
      // surfacing as a 500 to the caller.
    }

    return { partyId: party.id, dealId: deal!.id, created: true };
  });

  // Alert + auto-reply only on a genuinely new inbound lead, run after the
  // transaction above has committed — not from inside it, so a mail send
  // never blocks on (or gets rolled back with) the insert it's reacting
  // to. Deliberately best-effort: a transient SMTP failure here must not
  // turn an already-recorded lead into a 500 for the caller.
  if (result.created) {
    await withTenant({ orgId, userId: null, isStaff: false }, async (q) => {
      await sendInstantLeadAlert(q, orgId, {
        partyId: result.partyId, name: input.name, source: input.source,
        message: input.alertMessage ?? (input.details ? JSON.stringify(input.details) : null),
        isHighValue,
      }).catch((err) => onError?.(err, 'instant lead alert failed'));

      // Only for leads from website forms/Growth Scan, never imported
      // lists — this path is exactly that boundary, so no extra check
      // needed here beyond "a genuinely new lead."
      await sendOrgMetaEvent(q, orgId, {
        eventName: 'Lead', eventId, email: input.email, phone: input.phone,
      }, { partyId: result.partyId }).catch((err) => onError?.(err, 'meta capi lead send failed'));

      await maybeSendAutoReply(q, orgId, {
        partyId: result.partyId, email: input.email, isSpam: !!input.honeypot,
      }).catch((err) => onError?.(err, 'lead auto-reply failed'));
    });
  }

  return result;
}

export async function touchIntakeKeyUsage(q: Querier, intakeKeyId: string): Promise<void> {
  await q.exec(`UPDATE operate_intake_keys SET last_used_at = now() WHERE id = $1`, [intakeKeyId]);
}
