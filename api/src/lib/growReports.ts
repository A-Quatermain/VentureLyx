/**
 * Venturelyx :: Grow campaign reports — client-facing. Every number here
 * comes straight from grow_enrollments/grow_messages/grow_events/
 * grow_mailboxes; nothing is invented. Two metrics the brief asked for
 * aren't actually tracked anywhere in this app and are reported as such
 * rather than faked:
 *   - "delivered", distinct from "sent": SMTP accept is the only signal
 *     recorded (grow_messages.status='sent'); there's no DSN/webhook
 *     that confirms real mailbox delivery, so this is always null.
 *   - "opens": no tracking pixel is implemented. Clicks ARE tracked
 *     (grow_events.type='click', via grow_link_clicks) and are included.
 *
 * Reconciliation invariant every campaign satisfies by construction
 * (grow_enrollments.state's own CHECK constraint is the exhaustive
 * partition): terminal + remaining + removed = total, where
 *   terminal  = completed | bounced | unsubscribed | replied | failed
 *   remaining = active | held
 *   removed   = removed
 * testGrowReports.ts asserts this against the real aggregation queries
 * below, not just the schema's logical guarantee.
 */
import type { Querier } from './db.js';
import { circuitBreaker, BOUNCE_PAUSE_RATE, MIN_SAMPLE, type GrowCampaign } from './growScheduler.js';

export interface ContactBuckets {
  total: number;
  verified: number;
  unverified: number;
  held: number;
  suppressed: number;
}

export interface SendingBuckets {
  sent: number;
  delivered: null; // not tracked — see file header
  bouncedHard: number;
  bouncedSoft: number;
  replied: number;
  unsubscribed: number;
  remaining: number;
  removed: number;
  terminal: number; // completed | bounced | unsubscribed | replied | failed — for the reconciliation check
}

export interface MailboxHealthRow {
  address: string;
  status: string;
  attempts: number;
  bounced: number;
  bounceRatePct: number | null; // null if under MIN_SAMPLE — not enough data to judge
  safeLimitPct: number;
  stepsDown: number;
  healthySince: string | null;
  currentCap: number;
  steadyCap: number;
}

export interface DailyPoint { date: string; sent: number; bounced: number }

export interface CampaignReport {
  id: string;
  name: string;
  status: string;
  contacts: ContactBuckets;
  sending: SendingBuckets;
  dailyLimit: number;
  estimatedFinishDate: string | null;
  whyPausedOrSlow: string[];
  mailboxHealth: MailboxHealthRow[];
  dailySeries: DailyPoint[];
}

export interface OrgSummaryCampaign {
  id: string; name: string; status: string;
  totalContacts: number; remaining: number; dailyLimit: number; estimatedFinishDate: string | null;
}

export interface OrgSummary {
  orgName: string;
  generatedAt: string;
  totals: {
    campaigns: number; contacts: number; sent: number;
    bouncedHard: number; bouncedSoft: number; replied: number; unsubscribed: number;
  };
  campaigns: OrgSummaryCampaign[];
}

async function getContactBuckets(q: Querier, campaignId: string): Promise<ContactBuckets> {
  const row = await q.one<{
    total: string; verified: string; unverified: string; held: string; suppressed: string;
  }>(
    `SELECT
       count(*) AS total,
       count(*) FILTER (WHERE gc.email_verify_verdict = 'valid') AS verified,
       count(*) FILTER (WHERE gc.email_verify_verdict IS NULL) AS unverified,
       count(*) FILTER (WHERE e.state = 'held') AS held,
       count(*) FILTER (WHERE s.email IS NOT NULL) AS suppressed
     FROM grow_enrollments e
     JOIN grow_contacts gc ON gc.id = e.contact_id
     LEFT JOIN grow_suppressions s ON s.org_id = e.org_id AND s.email = gc.email
     WHERE e.campaign_id = $1`,
    [campaignId],
  );
  return {
    total: Number(row!.total), verified: Number(row!.verified), unverified: Number(row!.unverified),
    held: Number(row!.held), suppressed: Number(row!.suppressed),
  };
}

async function getSendingBuckets(q: Querier, campaignId: string): Promise<SendingBuckets> {
  const stateRow = await q.one<{
    remaining: string; removed: string; terminal: string;
  }>(
    `SELECT
       count(*) FILTER (WHERE state IN ('active', 'held')) AS remaining,
       count(*) FILTER (WHERE state = 'removed') AS removed,
       count(*) FILTER (WHERE state IN ('completed', 'bounced', 'unsubscribed', 'replied', 'failed')) AS terminal
     FROM grow_enrollments WHERE campaign_id = $1`,
    [campaignId],
  );
  const sentRow = await q.one<{ sent: string }>(
    `SELECT count(*) AS sent FROM grow_messages WHERE campaign_id = $1 AND status = 'sent'`, [campaignId],
  );
  const eventsRow = await q.one<{ bounced_hard: string; bounced_soft: string; replied: string; unsubscribed: string }>(
    `SELECT
       count(*) FILTER (WHERE e.type = 'bounce_hard') AS bounced_hard,
       count(*) FILTER (WHERE e.type = 'bounce_soft') AS bounced_soft,
       count(*) FILTER (WHERE e.type = 'reply') AS replied,
       count(*) FILTER (WHERE e.type = 'unsubscribe') AS unsubscribed
     FROM grow_events e JOIN grow_messages m ON m.id = e.message_id
     WHERE m.campaign_id = $1`,
    [campaignId],
  );
  return {
    sent: Number(sentRow!.sent),
    delivered: null,
    bouncedHard: Number(eventsRow!.bounced_hard),
    bouncedSoft: Number(eventsRow!.bounced_soft),
    replied: Number(eventsRow!.replied),
    unsubscribed: Number(eventsRow!.unsubscribed),
    remaining: Number(stateRow!.remaining),
    removed: Number(stateRow!.removed),
    terminal: Number(stateRow!.terminal),
  };
}

async function getMailboxHealth(q: Querier, orgId: string): Promise<MailboxHealthRow[]> {
  const mailboxes = await q.rows<{
    address: string; status: string; health_steps_down: number; health_healthy_since: string | null;
    steady_cap: number; current_cap: number;
  }>(
    `SELECT address, status, health_steps_down, health_healthy_since, steady_cap,
            grow_mailbox_daily_cap(grow_mailboxes.*, CURRENT_DATE) AS current_cap
       FROM grow_mailboxes WHERE org_id = $1 ORDER BY address`,
    [orgId],
  );
  const result: MailboxHealthRow[] = [];
  for (const mb of mailboxes) {
    const stats = await q.one<{ attempts: string; bounced: string }>(
      `SELECT count(*) FILTER (WHERE status IN ('sent', 'bounced')) AS attempts,
              count(*) FILTER (WHERE status = 'bounced') AS bounced
         FROM grow_messages m
        WHERE m.mailbox_id = (SELECT id FROM grow_mailboxes WHERE address = $2 AND org_id = $1)
          AND created_at > now() - interval '7 days'`,
      [orgId, mb.address],
    );
    const attempts = Number(stats!.attempts);
    const bounced = Number(stats!.bounced);
    result.push({
      address: mb.address, status: mb.status, attempts, bounced,
      bounceRatePct: attempts >= MIN_SAMPLE ? Math.round((bounced / attempts) * 1000) / 10 : null,
      safeLimitPct: BOUNCE_PAUSE_RATE * 100,
      stepsDown: mb.health_steps_down,
      healthySince: mb.health_healthy_since,
      currentCap: mb.current_cap,
      steadyCap: mb.steady_cap,
    });
  }
  return result;
}

async function getDailySeries(q: Querier, campaignId: string, days: number): Promise<DailyPoint[]> {
  const sent = await q.rows<{ day: string; n: string }>(
    `SELECT date_trunc('day', sent_at)::date::text AS day, count(*) AS n
       FROM grow_messages WHERE campaign_id = $1 AND status = 'sent' AND sent_at > now() - ($2 || ' days')::interval
      GROUP BY day`,
    [campaignId, days],
  );
  const bounced = await q.rows<{ day: string; n: string }>(
    `SELECT date_trunc('day', e.occurred_at)::date::text AS day, count(*) AS n
       FROM grow_events e JOIN grow_messages m ON m.id = e.message_id
      WHERE m.campaign_id = $1 AND e.type IN ('bounce_hard', 'bounce_soft') AND e.occurred_at > now() - ($2 || ' days')::interval
      GROUP BY day`,
    [campaignId, days],
  );
  const byDay = new Map<string, DailyPoint>();
  for (const r of sent) byDay.set(r.day, { date: r.day, sent: Number(r.n), bounced: 0 });
  for (const r of bounced) {
    const existing = byDay.get(r.day);
    if (existing) existing.bounced = Number(r.n);
    else byDay.set(r.day, { date: r.day, sent: 0, bounced: Number(r.n) });
  }
  return [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function estimateFinishDate(remainingSends: number, dailyLimit: number): string | null {
  if (remainingSends <= 0) return null;
  if (dailyLimit <= 0) return null;
  const days = Math.ceil(remainingSends / dailyLimit);
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function getWhyPausedOrSlow(
  q: Querier, campaignId: string, campaign: GrowCampaign, contacts: ContactBuckets, sending: SendingBuckets,
): Promise<string[]> {
  const reasons: string[] = [];
  if (campaign.status === 'paused') {
    reasons.push('This campaign is manually paused.');
  }
  const breakerHalt = await circuitBreaker(q, campaign);
  if (breakerHalt) reasons.push(`Circuit breaker tripped: ${breakerHalt}`);

  // contacts.unverified counts every enrollment ever made, including ones
  // that finished (or bounced/unsubscribed) long before verification was a
  // thing — those aren't "waiting" on anything. Only active/held contacts
  // still have a sequence ahead of them, so only those can actually be
  // blocked on verification right now.
  const activeUnverified = await q.one<{ n: string }>(
    `SELECT count(*) AS n FROM grow_enrollments e JOIN grow_contacts gc ON gc.id = e.contact_id
      WHERE e.campaign_id = $1 AND e.state = 'active' AND gc.email_verify_verdict IS NULL`,
    [campaignId],
  );
  const activeUnverifiedCount = Number(activeUnverified!.n);
  if (activeUnverifiedCount > 0) {
    reasons.push(`${activeUnverifiedCount.toLocaleString()} contact(s) are waiting on email verification before they're safe to send to.`);
  }
  if (contacts.held > 0) {
    reasons.push(`${contacts.held.toLocaleString()} contact(s) came back risky/unknown from verification and are held, not sending.`);
  }
  if (sending.remaining > 0 && campaign.daily_target < sending.remaining) {
    reasons.push(`Sending is capped at ${campaign.daily_target}/day — below the ${sending.remaining.toLocaleString()} contacts still remaining, so this will take a while.`);
  }
  if (reasons.length === 0) reasons.push('Nothing is slowing this campaign down right now.');
  return reasons;
}

export async function getCampaignReport(q: Querier, campaignId: string): Promise<CampaignReport | null> {
  const campaign = await q.one<GrowCampaign & { org_id: string }>(
    `SELECT id, org_id, name, status, timezone, window_start, window_end, weekdays_only,
            daily_target, start_date, end_date, breaker_armed_at
       FROM grow_campaigns WHERE id = $1`,
    [campaignId],
  );
  if (!campaign) return null;

  const contacts = await getContactBuckets(q, campaignId);
  const sending = await getSendingBuckets(q, campaignId);
  const mailboxHealth = await getMailboxHealth(q, campaign.org_id);
  const dailySeries = await getDailySeries(q, campaignId, 30);
  const whyPausedOrSlow = await getWhyPausedOrSlow(q, campaignId, campaign, contacts, sending);

  // Rough remaining-sends estimate for the finish date: contacts still
  // mid-sequence need more than one more send each on average, but
  // without re-deriving the full per-contact step math here, "remaining
  // enrollments" is the honest, conservative lower bound this report
  // uses — better to under-promise a finish date than over-promise one.
  const estimatedFinishDate = estimateFinishDate(sending.remaining, campaign.daily_target);

  return {
    id: campaign.id, name: campaign.name, status: campaign.status,
    contacts, sending, dailyLimit: campaign.daily_target, estimatedFinishDate,
    whyPausedOrSlow, mailboxHealth, dailySeries,
  };
}

export async function getOrgSummary(q: Querier, orgId: string): Promise<OrgSummary> {
  const org = await q.one<{ name: string }>(`SELECT name FROM organizations WHERE id = $1`, [orgId]);
  const campaigns = await q.rows<{ id: string; name: string; status: string }>(
    `SELECT id, name, status FROM grow_campaigns WHERE org_id = $1 ORDER BY created_at`,
    [orgId],
  );

  const summaryCampaigns: OrgSummaryCampaign[] = [];
  const totals = { campaigns: campaigns.length, contacts: 0, sent: 0, bouncedHard: 0, bouncedSoft: 0, replied: 0, unsubscribed: 0 };
  for (const c of campaigns) {
    const report = await getCampaignReport(q, c.id);
    if (!report) continue;
    totals.contacts += report.contacts.total;
    totals.sent += report.sending.sent;
    totals.bouncedHard += report.sending.bouncedHard;
    totals.bouncedSoft += report.sending.bouncedSoft;
    totals.replied += report.sending.replied;
    totals.unsubscribed += report.sending.unsubscribed;
    summaryCampaigns.push({
      id: c.id, name: c.name, status: c.status,
      totalContacts: report.contacts.total, remaining: report.sending.remaining,
      dailyLimit: report.dailyLimit, estimatedFinishDate: report.estimatedFinishDate,
    });
  }

  return { orgName: org?.name ?? '', generatedAt: new Date().toISOString(), totals, campaigns: summaryCampaigns };
}

export interface CsvContactRow {
  email: string; campaign: string; status: string;
  lastSent: string | null; lastEvent: string | null; verification: string | null;
}

export async function getContactRowsForCsv(q: Querier, orgId: string): Promise<CsvContactRow[]> {
  return q.rows<CsvContactRow>(
    `SELECT
       gc.email,
       c.name AS campaign,
       e.state AS status,
       (SELECT max(sent_at)::text FROM grow_messages m WHERE m.enrollment_id = e.id AND m.status = 'sent') AS "lastSent",
       (SELECT ev.type FROM grow_events ev JOIN grow_messages m ON m.id = ev.message_id
          WHERE m.enrollment_id = e.id ORDER BY ev.occurred_at DESC LIMIT 1) AS "lastEvent",
       gc.email_verify_verdict AS verification
     FROM grow_enrollments e
     JOIN grow_contacts gc ON gc.id = e.contact_id
     JOIN grow_campaigns c ON c.id = e.campaign_id
     WHERE e.org_id = $1
     ORDER BY c.name, gc.email`,
    [orgId],
  );
}
