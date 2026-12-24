/**
 * Venturelyx :: speed-to-lead instant owner alert (docs/specs/speed-to-lead.md).
 *
 * Fires inline, synchronously, from the same request that creates the
 * lead (routes/operateIntake.ts) — no job queue, since an inline email
 * send comfortably clears the 60-second target on its own and this
 * codebase doesn't have a background queue for anything this light
 * (job_queue exists but is for ScaleSEO crawls/Grow sends, a different
 * weight class of work).
 */
import type { Querier } from './db.js';
import { sendEmail } from './email.js';
import { leadOwnerAlertEmail } from './emailTemplates.js';
import { sendPushToOrgUsers } from './webPush.js';

const APP_BASE_URL = process.env.APP_BASE_URL ?? 'https://app.venturelyx.com';

export async function orgOwnerEmails(q: Querier, orgId: string): Promise<string[]> {
  const rows = await q.rows<{ email: string }>(
    `SELECT DISTINCT u.email FROM memberships m
       JOIN users u ON u.id = m.user_id
      WHERE m.org_id = $1 AND m.role = 'owner'`,
    [orgId],
  );
  return rows.map((r) => r.email);
}

export async function sendInstantLeadAlert(q: Querier, orgId: string, input: {
  partyId: string; name: string; source: string; message: string | null; isHighValue?: boolean;
}): Promise<void> {
  const leadUrl = `${APP_BASE_URL}/operate/customers/${input.partyId}`;

  // Push is a separate, per-user opt-in channel (Part 5 of the
  // 2026-12-24 brief) from the org-wide "Instant owner alert" email
  // setting below — a member who turned on push for new leads gets it
  // regardless of that org-level email toggle, since push was an
  // explicit choice this specific person made, not an org policy.
  await sendPushToOrgUsers(orgId, 'new_lead', {
    title: input.isHighValue ? 'New high-value lead' : 'New lead',
    body: input.name, url: leadUrl,
  });
  if (input.isHighValue) {
    await sendPushToOrgUsers(orgId, 'high_value_lead', { title: 'New high-value lead', body: input.name, url: leadUrl });
  }

  const org = await q.one<{ settings: Record<string, unknown> | null }>(
    `SELECT settings FROM organizations WHERE id = $1`, [orgId],
  );
  // Default ON per the spec — an org that's never touched this setting
  // gets alerts, not silence.
  const enabled = (org?.settings?.lead_alerts_enabled as boolean | undefined) ?? true;
  if (!enabled) return;

  const emails = await orgOwnerEmails(q, orgId);
  if (emails.length === 0) return;

  const { subject, html, text } = leadOwnerAlertEmail({
    name: input.name, source: input.source, message: input.message, leadUrl, isHighValue: input.isHighValue,
  });
  await Promise.all(
    emails.map((to) => sendEmail(q, { to, subject, html, text, template: 'lead_owner_alert', orgId })),
  );
}
