/**
 * Venturelyx :: transactional email templates.
 *
 * Plain inline-styled HTML, not React Email — one more dependency for six
 * fairly simple templates wasn't worth it, and table-based inline-style
 * HTML is the one format every mail client reliably renders. Every
 * template returns {subject, html, text} — text is a real plain-text
 * alternative, not html-stripped, since every one of these is a security-
 * or money-relevant email where a client rendering only plain text (some
 * corporate filters do) must still be fully usable.
 */
interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

const BRAND_COLOR = '#4F46E5';

function layout(bodyHtml: string): string {
  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#f4f4f7;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
    <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f7;padding:32px 16px;">
      <tr><td align="center">
        <table width="480" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;">
          <tr><td style="padding:28px 32px 0 32px;">
            <span style="font-size:20px;font-weight:700;color:${BRAND_COLOR};letter-spacing:-0.01em;">Venturelyx</span>
          </td></tr>
          <tr><td style="padding:24px 32px 32px 32px;color:#1f2937;font-size:15px;line-height:1.6;">
            ${bodyHtml}
          </td></tr>
        </table>
        <p style="color:#9ca3af;font-size:12px;margin-top:20px;">Venturelyx &middot; https://venturelyx.com</p>
      </td></tr>
    </table>
  </body>
</html>`;
}

function button(label: string, url: string): string {
  return `<a href="${url}" style="display:inline-block;background:${BRAND_COLOR};color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 24px;border-radius:8px;margin:16px 0;">${label}</a>`;
}

// Every other template here interpolates org-controlled strings (org
// name, plan labels); the two lead templates below are the first to
// interpolate a stranger's own form submission (name/message/contact
// info from an org's own website visitor) straight into HTML, so this
// is the first place that actually needs it.
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function passwordResetEmail(resetUrl: string): RenderedEmail {
  return {
    subject: 'Reset your Venturelyx password',
    html: layout(`
      <p>We received a request to reset your Venturelyx password.</p>
      ${button('Reset password', resetUrl)}
      <p style="color:#6b7280;font-size:13px;">This link expires in 30 minutes and can only be used once. If you didn't request this, you can ignore this email — your password hasn't been changed.</p>
    `),
    text: `We received a request to reset your Venturelyx password.\n\n${resetUrl}\n\nThis link expires in 30 minutes and can only be used once. If you didn't request this, you can ignore this email.`,
  };
}

export function emailVerificationEmail(verifyUrl: string): RenderedEmail {
  return {
    subject: 'Verify your Venturelyx email address',
    html: layout(`
      <p>One more step — confirm this is your email address.</p>
      ${button('Verify email', verifyUrl)}
      <p style="color:#6b7280;font-size:13px;">This link expires in 24 hours.</p>
    `),
    text: `Confirm your email address:\n\n${verifyUrl}\n\nThis link expires in 24 hours.`,
  };
}

export function orgInviteEmail(orgName: string, inviterName: string, acceptUrl: string): RenderedEmail {
  return {
    subject: `${inviterName} invited you to ${orgName} on Venturelyx`,
    html: layout(`
      <p><strong>${inviterName}</strong> invited you to join <strong>${orgName}</strong> on Venturelyx.</p>
      ${button('Accept invite', acceptUrl)}
      <p style="color:#6b7280;font-size:13px;">This link expires in 7 days.</p>
    `),
    text: `${inviterName} invited you to join ${orgName} on Venturelyx.\n\n${acceptUrl}\n\nThis link expires in 7 days.`,
  };
}

export function billingReceiptEmail(orgName: string, amount: string, planLabel: string): RenderedEmail {
  return {
    subject: 'Your Venturelyx payment receipt',
    html: layout(`
      <p>This confirms a successful payment for <strong>${orgName}</strong>.</p>
      <table width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0;border-top:1px solid #e5e7eb;border-bottom:1px solid #e5e7eb;">
        <tr><td style="padding:10px 0;color:#6b7280;">Plan</td><td style="padding:10px 0;text-align:right;">${planLabel}</td></tr>
        <tr><td style="padding:10px 0;color:#6b7280;">Amount</td><td style="padding:10px 0;text-align:right;font-weight:600;">${amount}</td></tr>
      </table>
      <p style="color:#6b7280;font-size:13px;">Manage your subscription anytime from Settings &rarr; Billing.</p>
    `),
    text: `Payment received for ${orgName}.\n\nPlan: ${planLabel}\nAmount: ${amount}\n\nManage your subscription from Settings -> Billing.`,
  };
}

export function billingPaymentFailedEmail(orgName: string, manageUrl: string): RenderedEmail {
  return {
    subject: 'Action needed: your Venturelyx payment failed',
    html: layout(`
      <p>We couldn't process the most recent payment for <strong>${orgName}</strong>.</p>
      <p>Your modules are still active for now, but please update your payment method soon to avoid an interruption.</p>
      ${button('Update payment method', manageUrl)}
    `),
    text: `We couldn't process the most recent payment for ${orgName}.\n\nYour modules are still active for now, but please update your payment method soon to avoid an interruption.\n\n${manageUrl}`,
  };
}

export function growthScanReportEmail(reportUrl: string, healthScore: number | null): RenderedEmail {
  const scoreLine = healthScore !== null ? `Your site's health score: <strong>${healthScore}/100</strong>.` : `Your scan is finishing up — the full report will be ready shortly.`;
  return {
    subject: 'Your free Venturelyx Growth Scan is ready',
    html: layout(`
      <p>Here's your Growth Scan report.</p>
      <p>${scoreLine}</p>
      ${button('View your full report', reportUrl)}
      <p style="color:#6b7280;font-size:13px;">No obligation — this is yours to keep either way.</p>
    `),
    text: `Here's your Growth Scan report.\n\n${scoreLine.replace(/<[^>]+>/g, '')}\n\n${reportUrl}`,
  };
}

export function paymentLinkEmail(orgName: string, planLabel: string, checkoutUrl: string): RenderedEmail {
  return {
    subject: `Complete your Venturelyx ${planLabel} setup`,
    html: layout(`
      <p>You're one step from getting started with Venturelyx ${planLabel.toLowerCase()} for <strong>${orgName}</strong>.</p>
      ${button('Continue to secure payment', checkoutUrl)}
      <p style="color:#6b7280;font-size:13px;">This link is unique to you — please don't share it. If you weren't expecting this, you can ignore it.</p>
    `),
    text: `You're one step from getting started with Venturelyx ${planLabel.toLowerCase()} for ${orgName}.\n\n${checkoutUrl}`,
  };
}

export function onboardingWelcomeEmail(orgName: string, setPasswordUrl: string): RenderedEmail {
  return {
    subject: `Welcome to Venturelyx — let's get ${orgName} set up`,
    html: layout(`
      <p>Payment confirmed — welcome to Venturelyx!</p>
      <p>Set your password to access your onboarding checklist for <strong>${orgName}</strong>.</p>
      ${button('Set your password', setPasswordUrl)}
      <p style="color:#6b7280;font-size:13px;">This link expires in 7 days.</p>
    `),
    text: `Payment confirmed — welcome to Venturelyx!\n\nSet your password to access your onboarding checklist for ${orgName}:\n\n${setPasswordUrl}\n\nThis link expires in 7 days.`,
  };
}

const TRIAL_NUDGE_SUBJECT: Record<1 | 3 | 6, string> = {
  1: "Quick start: finish setting up {org}",
  3: "A few steps left on your Venturelyx setup",
  6: 'Your trial ends soon — finish setting up {org}',
};

export function trialNudgeEmail(
  orgName: string, day: 1 | 3 | 6, unfinished: string[], checklistUrl: string,
): RenderedEmail {
  const subject = TRIAL_NUDGE_SUBJECT[day].replace('{org}', orgName);
  const items = unfinished.map((label) => `<li>${escapeHtml(label)}</li>`).join('');
  const intro = day === 6
    ? "Your trial wraps up soon — here's what's still worth doing before then:"
    : "Here's what's still left on your getting-started checklist:";
  return {
    subject,
    html: layout(`
      <p>${intro}</p>
      <ul style="padding-left:20px;margin:12px 0;">${items}</ul>
      ${button('Finish setup', checklistUrl)}
    `),
    text: `${intro}\n\n${unfinished.map((l) => `- ${l}`).join('\n')}\n\n${checklistUrl}`,
  };
}

// docs/specs/speed-to-lead.md's instant owner alert — name/source/message
// are a stranger's own form submission, escaped before interpolation
// (see escapeHtml's own comment above).
export function leadOwnerAlertEmail(input: {
  name: string; source: string; message: string | null; leadUrl: string; isHighValue?: boolean;
}): RenderedEmail {
  const name = escapeHtml(input.name);
  const source = escapeHtml(input.source);
  const message = input.message ? escapeHtml(input.message) : null;
  return {
    subject: input.isHighValue ? `HIGH-VALUE: New lead: ${input.name}` : `New lead: ${input.name}`,
    html: layout(`
      <p><strong>${name}</strong> just came in via ${source}.</p>
      ${message ? `<p style="background:#f4f4f7;border-radius:8px;padding:12px 16px;color:#374151;">${message}</p>` : ''}
      ${button('View this lead', input.leadUrl)}
      <p style="color:#6b7280;font-size:13px;">Fast responses convert best — most leads go cold after the first 15 minutes.</p>
    `),
    text: `${input.name} just came in via ${source}.\n\n${input.message ? `${input.message}\n\n` : ''}View this lead: ${input.leadUrl}\n\nFast responses convert best — most leads go cold after the first 15 minutes.`,
  };
}

// The body is the org's own edited template with {{business_name}} etc.
// already substituted server-side (routes/operateIntake.ts). Escaped and
// newlines turned into <br> for the same reason the owner-alert template
// escapes its input — not an XSS boundary here (an org admin already
// controls their own outbound mail), but without it a literal "<" typed
// as everyday text would render as a stray tag instead of itself.
export function leadAutoReplyEmail(subject: string, body: string): RenderedEmail {
  return {
    subject,
    html: layout(`<p>${escapeHtml(body).replace(/\n/g, '<br>')}</p>`),
    text: body,
  };
}

// "Ask for a review" (reviews phase 1). `message` is the owner's own,
// possibly-edited draft text (customer/business name already substituted
// in by the caller) — escaped like leadAutoReplyEmail's own body, for the
// same reason: not an XSS boundary, just so a literal "<" survives as
// text. The review link itself is never part of that editable text,
// always appended as its own button, so an edit can't accidentally drop it.
export function reviewRequestEmail(input: {
  reviewUrl: string; subject: string; message: string;
}): RenderedEmail {
  const message = escapeHtml(input.message).replace(/\n/g, '<br>');
  return {
    subject: input.subject,
    html: layout(`
      <p>${message}</p>
      ${button('Leave a review', input.reviewUrl)}
    `),
    text: `${input.message}\n\nLeave a review: ${input.reviewUrl}`,
  };
}

export function waitlistConfirmationEmail(businessName: string | null): RenderedEmail {
  return {
    subject: "You're on the Venturelyx waitlist",
    html: layout(`
      <p>Thanks for your interest in Venturelyx${businessName ? ` for <strong>${businessName}</strong>` : ''}.</p>
      <p>We'll reach out as soon as a spot opens up.</p>
    `),
    text: `Thanks for your interest in Venturelyx${businessName ? ` for ${businessName}` : ''}.\n\nWe'll reach out as soon as a spot opens up.`,
  };
}

// Build module (docs/specs/build-module.md) — an AI-drafted lead/deal
// follow-up, owner-approved and possibly owner-edited before this is ever
// called, so `body` is treated the same as reviewRequestEmail's `message`:
// escaped so a literal "<" survives as text, not an XSS boundary.
export function buildActionEmail(input: { subject: string; body: string }): RenderedEmail {
  const body = escapeHtml(input.body).replace(/\n/g, '<br>');
  return {
    subject: input.subject,
    html: layout(`<p>${body}</p>`),
    text: input.body,
  };
}

// Build module's morning digest to the owner — "N actions waiting for
// approval", linking to the Approval Inbox. Never includes any action's
// own draft content (that's for the inbox itself, not an email), so there
// is nothing here that needs escaping beyond the org name already handled
// elsewhere in this file.
export function buildDigestEmail(count: number, inboxUrl: string): RenderedEmail {
  const plural = count === 1 ? 'action' : 'actions';
  return {
    subject: `${count} ${plural} waiting for approval`,
    html: layout(`
      <p>Build has ${count} proposed ${plural} waiting in your Approval Inbox — drafted follow-ups, review replies, and a few other things it noticed, each with the reason it was proposed.</p>
      ${button('Review in Build', inboxUrl)}
      <p style="color:#6b7280;font-size:13px;">Nothing here has been sent — every one of these waits for you to approve, edit, reject, or snooze it.</p>
    `),
    text: `Build has ${count} proposed ${plural} waiting in your Approval Inbox.\n\n${inboxUrl}\n\nNothing here has been sent — every one of these waits for your approval.`,
  };
}

export function dataExportReadyEmail(orgName: string, downloadUrl: string, expiresHours: number): RenderedEmail {
  return {
    subject: `Your ${orgName} data export is ready`,
    html: layout(`
      <p>The data export you requested for <strong>${orgName}</strong> is ready to download.</p>
      ${button('Download export', downloadUrl)}
      <p style="color:#6b7280;font-size:13px;">This link expires in ${expiresHours} hours and works once. If you didn't request this, you can ignore this email — nobody else can access your data without a Venturelyx login.</p>
    `),
    text: `Your data export for ${orgName} is ready.\n\n${downloadUrl}\n\nThis link expires in ${expiresHours} hours and works once.`,
  };
}

export function dataExportFailedEmail(orgName: string): RenderedEmail {
  return {
    subject: `Your ${orgName} data export failed`,
    html: layout(`
      <p>The data export you requested for <strong>${orgName}</strong> couldn't be completed. Nothing was lost — your data is untouched. Try again from Settings, and contact support if it keeps failing.</p>
    `),
    text: `Your data export for ${orgName} couldn't be completed. Nothing was lost — your data is untouched. Try again from Settings.`,
  };
}

export function orgDeletionScheduledEmail(
  orgName: string, purgeDate: string, restoreUrl: string,
): RenderedEmail {
  return {
    subject: `${orgName} is scheduled for deletion`,
    html: layout(`
      <p><strong>${orgName}</strong> has been scheduled for deletion. You and your team have been signed out, and any Stripe subscription has been cancelled.</p>
      <p>Everything is kept for <strong>30 days</strong> — until <strong>${purgeDate}</strong> — in case this was a mistake. After that, it's permanently and irreversibly deleted.</p>
      ${button('Restore this organization', restoreUrl)}
      <p style="color:#6b7280;font-size:13px;">This link works once, any time before ${purgeDate}. If you meant to delete this organization, you don't need to do anything else.</p>
    `),
    text: `${orgName} has been scheduled for deletion. You and your team have been signed out, and any Stripe subscription has been cancelled.\n\nEverything is kept until ${purgeDate} in case this was a mistake.\n\nRestore: ${restoreUrl}\n\nIf you meant to delete it, you don't need to do anything else.`,
  };
}

export function orgRestoredEmail(orgName: string, loginUrl: string): RenderedEmail {
  return {
    subject: `${orgName} has been restored`,
    html: layout(`
      <p><strong>${orgName}</strong> is no longer scheduled for deletion — everything is back exactly as it was.</p>
      ${button('Sign in', loginUrl)}
      <p style="color:#6b7280;font-size:13px;">Everyone on your team was signed out when deletion was requested — you'll each need to sign in again. Note that any Stripe subscription was cancelled and does not resume automatically; you may need to resubscribe from Settings.</p>
    `),
    text: `${orgName} is no longer scheduled for deletion — everything is back exactly as it was.\n\n${loginUrl}\n\nEveryone on your team was signed out; you'll each need to sign in again. Any Stripe subscription was cancelled and does not resume automatically.`,
  };
}

export function accountDeletedEmail(fullName: string): RenderedEmail {
  return {
    subject: `Your Venturelyx account has been deleted`,
    html: layout(`
      <p>Hi ${escapeHtml(fullName) || 'there'},</p>
      <p>Your Venturelyx account has been deleted, as you requested. You've been signed out everywhere, and your login no longer works.</p>
      <p style="color:#6b7280;font-size:13px;">Any business you were part of keeps its own data — only your personal account and access were removed. If you didn't request this, contact support immediately.</p>
    `),
    text: `Your Venturelyx account has been deleted, as you requested. You've been signed out everywhere.\n\nAny business you were part of keeps its own data — only your personal account and access were removed. If you didn't request this, contact support immediately.`,
  };
}

export function uptimeDownEmail(target: string, error: string): RenderedEmail {
  return {
    subject: `DOWN: ${target}`,
    html: layout(`
      <p><strong>${escapeHtml(target)}</strong> has failed its last two uptime checks in a row.</p>
      <p style="color:#6b7280;font-size:13px;">${escapeHtml(error)}</p>
    `),
    text: `${target} has failed its last two uptime checks in a row.\n\n${error}`,
  };
}

export function uptimeRecoveredEmail(target: string): RenderedEmail {
  return {
    subject: `RECOVERED: ${target}`,
    html: layout(`<p><strong>${escapeHtml(target)}</strong> is back up.</p>`),
    text: `${target} is back up.`,
  };
}

export function campaignAutoPausedEmail(campaignName: string, reason: string, resumeUrl: string): RenderedEmail {
  return {
    subject: `Paused: ${campaignName}`,
    html: layout(`
      <p>Your campaign <strong>${escapeHtml(campaignName)}</strong> has been automatically paused to protect your sending reputation.</p>
      <p style="color:#6b7280;font-size:13px;">${escapeHtml(reason)}</p>
      <p>No more messages will go out from this campaign until you review it and resume it yourself.</p>
      ${button('Review and resume', resumeUrl)}
    `),
    text: `Your campaign "${campaignName}" has been automatically paused to protect your sending reputation.\n\n` +
      `${reason}\n\nNo more messages will go out until you review it and resume it yourself: ${resumeUrl}`,
  };
}

// The three appointment emails below all interpolate a booker's own
// name/notes — a stranger's form submission, same trust level as the lead
// templates above — so every dynamic field runs through escapeHtml.
function formatWhen(startsAt: Date, timezone: string): string {
  return startsAt.toLocaleString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZone: timezone, timeZoneName: 'short',
  });
}

export function appointmentConfirmationEmail(input: {
  orgName: string; title: string; startsAt: Date; timezone: string; notes: string | null;
}): RenderedEmail {
  const when = formatWhen(input.startsAt, input.timezone);
  return {
    subject: `Confirmed: ${input.title} with ${input.orgName}`,
    html: layout(`
      <p>Your appointment with <strong>${escapeHtml(input.orgName)}</strong> is confirmed.</p>
      <p style="font-size:17px;font-weight:600;margin:16px 0 4px;">${escapeHtml(input.title)}</p>
      <p style="color:#374151;margin:0 0 16px;">${when}</p>
      ${input.notes ? `<p style="color:#6b7280;font-size:13px;">${escapeHtml(input.notes)}</p>` : ''}
      <p style="color:#6b7280;font-size:13px;">A calendar invite is attached. We'll send a reminder 24 hours before.</p>
    `),
    text: `Your appointment with ${input.orgName} is confirmed.\n\n${input.title}\n${when}\n\n` +
      `${input.notes ? input.notes + '\n\n' : ''}A calendar invite is attached. We'll send a reminder 24 hours before.`,
  };
}

export function appointmentReminderEmail(input: {
  orgName: string; title: string; startsAt: Date; timezone: string;
}): RenderedEmail {
  const when = formatWhen(input.startsAt, input.timezone);
  return {
    subject: `Reminder: ${input.title} tomorrow with ${input.orgName}`,
    html: layout(`
      <p>This is a reminder of your upcoming appointment with <strong>${escapeHtml(input.orgName)}</strong>.</p>
      <p style="font-size:17px;font-weight:600;margin:16px 0 4px;">${escapeHtml(input.title)}</p>
      <p style="color:#374151;margin:0;">${when}</p>
    `),
    text: `Reminder: your appointment with ${input.orgName} is coming up.\n\n${input.title}\n${when}`,
  };
}

export function appointmentCancelledEmail(input: {
  orgName: string; title: string; startsAt: Date; timezone: string;
}): RenderedEmail {
  const when = formatWhen(input.startsAt, input.timezone);
  return {
    subject: `Cancelled: ${input.title} with ${input.orgName}`,
    html: layout(`
      <p>Your appointment with <strong>${escapeHtml(input.orgName)}</strong> has been cancelled.</p>
      <p style="color:#374151;margin:0;">${escapeHtml(input.title)} — ${when}</p>
    `),
    text: `Your appointment with ${input.orgName} has been cancelled.\n\n${input.title} — ${when}`,
  };
}
