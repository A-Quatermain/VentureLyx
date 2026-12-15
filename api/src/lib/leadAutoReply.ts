/**
 * Venturelyx :: speed-to-lead auto-reply to an inbound lead
 * (docs/specs/speed-to-lead.md). Per-org setting, default OFF
 * (organizations.settings.lead_auto_reply_enabled) — only fires for a
 * genuinely new, inbound, non-spam lead with a real email, routes/
 * operateIntake.ts is the only caller today (the only inbound channel
 * with a real owner to reply on behalf of — see this file's own header
 * on why Growth Scan leads aren't wired in yet).
 */
import type { Querier } from './db.js';
import { sendEmail } from './email.js';
import { leadAutoReplyEmail } from './emailTemplates.js';
import { recordFirstResponse } from './leadResponse.js';
import { logTimeline } from './timeline.js';
import { orgOwnerEmails } from './leadAlert.js';

export const DEFAULT_AUTO_REPLY_TEMPLATE =
  "Thanks for reaching out to {{business_name}}! We got your message and will get back to you shortly.";

function renderTemplate(template: string, businessName: string): string {
  return template.replace(/\{\{\s*business_name\s*\}\}/g, businessName);
}

export async function maybeSendAutoReply(q: Querier, orgId: string, input: {
  partyId: string; email: string; isSpam: boolean;
}): Promise<void> {
  if (input.isSpam) return;

  const org = await q.one<{ name: string; settings: Record<string, unknown> | null }>(
    `SELECT name, settings FROM organizations WHERE id = $1`, [orgId],
  );
  if (!org) return;
  // Default OFF per the spec — unlike the instant alert, an org has to
  // turn this on deliberately.
  const enabled = (org.settings?.lead_auto_reply_enabled as boolean | undefined) ?? false;
  if (!enabled) return;

  // At most one per email per 24h per org — checked against email_log
  // directly (no new table), counting any attempt (sent or failed) so a
  // persistently-failing SMTP config can't retry-storm the same address.
  const recent = await q.one<{ n: string }>(
    `SELECT count(*)::text AS n FROM email_log
      WHERE org_id = $1 AND to_address = $2 AND template = 'lead_auto_reply'
        AND created_at > now() - interval '24 hours'`,
    [orgId, input.email],
  );
  if (Number(recent?.n ?? '0') > 0) return;

  const template = (org.settings?.lead_auto_reply_template as string | undefined) ?? DEFAULT_AUTO_REPLY_TEMPLATE;
  const body = renderTemplate(template, org.name);
  const subject = `Thanks for reaching out to ${org.name}`;

  // Reply-To the owner — no per-org SMTP exists in this codebase today
  // (see lib/email.ts's own comment), so this is what makes a lead's
  // reply land in a real inbox instead of the shared no-reply sender.
  const owners = await orgOwnerEmails(q, orgId);
  const { html, text } = leadAutoReplyEmail(subject, body);
  const result = await sendEmail(q, {
    to: input.email, subject, html, text, template: 'lead_auto_reply', orgId,
    replyTo: owners[0] ?? null,
  });

  await recordFirstResponse(q, input.partyId, 'email_sent');
  await logTimeline(q, {
    orgId, partyId: input.partyId, eventType: 'lead.auto_reply_sent', module: 'operate',
    title: result.ok ? 'Auto-reply sent' : `Auto-reply failed: ${result.error}`,
    actorType: 'system', actorLabel: 'Auto-reply',
  });
}
