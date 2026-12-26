/**
 * Venturelyx :: trial-day-1/3/6 getting-started nudge emails.
 *
 * "Don't change any prices, plans, Stripe products, trial terms" (the
 * 2026-12-24 brief's own hard rule) — this only reads the trial's existing
 * start/end (billing_subscriptions.created_at/current_period_end, both
 * already written by routes/billing.ts's webhook handler) and sends an
 * email; it never touches Stripe or the trial length itself.
 *
 * Owner's own account only, per the brief — reuses leadAlert.ts's
 * orgOwnerEmails() (role = 'owner'), the same scope every other
 * owner-only notification in this app already uses, not every member.
 *
 * Dedup lives in organizations.settings.trial_nudges_sent (a plain array
 * of day numbers already sent), mirroring the setup checklist's own
 * settings-flag convention — no new table for three booleans per org.
 */
import { LIVE_ORG_STATUSES } from './orgStatus.js';
import type { Querier } from './db.js';
import { orgOwnerEmails } from './leadAlert.js';
import { sendEmail } from './email.js';
import { trialNudgeEmail } from './emailTemplates.js';
import { getSetupProgress, SETUP_STEP_LABELS } from './setupProgress.js';

const APP_BASE_URL = process.env.APP_BASE_URL ?? 'https://app.venturelyx.com';
const NUDGE_DAYS = [1, 3, 6] as const;

export interface TrialOrgRow {
  id: string;
  name: string;
  trial_started_at: string | Date;
  settings: Record<string, unknown> | null;
}

/** Cross-tenant by nature — call with withPlatform. */
export function listTrialingOrgs(q: Querier): Promise<TrialOrgRow[]> {
  return q.rows<TrialOrgRow>(
    `SELECT o.id, o.name, bs.created_at AS trial_started_at, o.settings
       FROM organizations o
       JOIN billing_subscriptions bs ON bs.org_id = o.id
      WHERE bs.status = 'trialing' AND o.status IN ${LIVE_ORG_STATUSES} AND o.deleted_at IS NULL`,
  );
}

/** Pure(ish) day-selection, split out so it's testable without a live
 *  trial sitting at exactly the right age. */
export function dueNudgeDay(trialStartedAt: Date, sentDays: number[], now: Date): 1 | 3 | 6 | null {
  const daysSinceStart = Math.floor((now.getTime() - trialStartedAt.getTime()) / 86_400_000);
  for (const day of NUDGE_DAYS) {
    if (daysSinceStart >= day && !sentDays.includes(day)) return day;
  }
  return null;
}

/** q must already be tenant-scoped to org.id. Returns the day sent, or
 *  null if nothing was due. Best-effort on the email itself — a failed
 *  send still records the attempt as "sent" (same reasoning as every
 *  other once-only notification here: a flapping SMTP config must not
 *  mean the same nudge re-fires forever). */
export async function sendTrialNudgeIfDue(q: Querier, org: TrialOrgRow, now: Date = new Date()): Promise<number | null> {
  const sentDays = Array.isArray(org.settings?.trial_nudges_sent) ? (org.settings!.trial_nudges_sent as number[]) : [];
  const trialStartedAt = org.trial_started_at instanceof Date ? org.trial_started_at : new Date(org.trial_started_at);
  const day = dueNudgeDay(trialStartedAt, sentDays, now);
  if (!day) return null;

  const progress = await getSetupProgress(q);
  const unfinished = progress.steps.filter((s) => !s.done).map((s) => SETUP_STEP_LABELS[s.key]);

  // Every step done already — no nudge is worth sending, but the day
  // still counts as "handled" so it's never re-evaluated once complete.
  if (unfinished.length > 0) {
    const emails = await orgOwnerEmails(q, org.id);
    const checklistUrl = `${APP_BASE_URL}/home`;
    const { subject, html, text } = trialNudgeEmail(org.name, day, unfinished, checklistUrl);
    await Promise.all(
      emails.map((to) => sendEmail(q, { to, subject, html, text, template: 'trial_nudge', orgId: org.id })),
    );
  }

  // Merge just this key in SQL: org.settings was read before the emails
  // went out, and writing it back whole could undo a change saved since.
  await q.exec(
    `UPDATE organizations SET settings = COALESCE(settings, '{}'::jsonb) || $1::jsonb WHERE id = $2`,
    [JSON.stringify({ trial_nudges_sent: [...sentDays, day] }), org.id],
  );
  return day;
}
