/**
 * Venturelyx :: Grow campaign reports verification script, same
 * convention as the other test*.ts scripts. Covers:
 *   - contacts/sending buckets match hand-built fixture data exactly
 *   - the reconciliation invariant (terminal + remaining + removed =
 *     total) against the real aggregation queries, not just the
 *     schema's logical guarantee
 *   - "delivered" is reported as untracked (null), never invented
 *   - cross-org isolation on the campaign report and the CSV export
 *   - org summary totals match the sum of its own campaign reports
 */
import { randomBytes } from 'node:crypto';
import { withPlatform, withTenant, shutdown, type Querier } from '../lib/db.js';
import { getOrgSummary, getCampaignReport, getContactRowsForCsv } from '../lib/growReports.js';

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function createOrg(q: Querier, slug: string, name: string): Promise<string> {
  const org = await q.one<{ id: string }>(
    `INSERT INTO organizations (slug, name, status, modules) VALUES ($1, $2, 'active', '{}'::jsonb) RETURNING id`,
    [slug, name],
  );
  return org!.id;
}

async function setupCampaignFixture(q: Querier, orgId: string, campaignName: string, emailPrefix: string) {
  const integration = await q.one<{ id: string }>(
    `INSERT INTO integrations (org_id, provider, status) VALUES ($1, 'smtp_test', 'connected') RETURNING id`, [orgId],
  );
  const domain = await q.one<{ id: string }>(
    `INSERT INTO grow_sending_domains (org_id, domain, provider) VALUES ($1, 'example-test.com', 'other') RETURNING id`, [orgId],
  );
  const mailbox = await q.one<{ id: string }>(
    `INSERT INTO grow_mailboxes (org_id, domain_id, integration_id, address, from_name, smtp_host, username)
     VALUES ($1, $2, $3, 'outreach@example-test.com', 'Test', 'smtp.example-test.com', 'outreach@example-test.com') RETURNING id`,
    [orgId, domain!.id, integration!.id],
  );
  const campaign = await q.one<{ id: string }>(
    `INSERT INTO grow_campaigns (org_id, name, status, daily_target) VALUES ($1, $2, 'running', 10) RETURNING id`,
    [orgId, campaignName],
  );

  async function addContact(email: string, verdict: string | null) {
    const c = await q.one<{ id: string }>(
      `INSERT INTO grow_contacts (org_id, email, recipient_domain, email_verify_verdict) VALUES ($1, $2, split_part($2, '@', 2), $3) RETURNING id`,
      [orgId, email, verdict],
    );
    return c!.id;
  }
  async function addEnrollment(contactId: string, state: string) {
    const e = await q.one<{ id: string }>(
      `INSERT INTO grow_enrollments (org_id, campaign_id, contact_id, state) VALUES ($1, $2, $3, $4) RETURNING id`,
      [orgId, campaign!.id, contactId, state],
    );
    return e!.id;
  }
  async function addMessage(enrollmentId: string, contactId: string, status: string) {
    const m = await q.one<{ id: string }>(
      `INSERT INTO grow_messages (org_id, campaign_id, enrollment_id, contact_id, mailbox_id, step_no, recipient_domain, subject, body, status, scheduled_at, sent_at)
       VALUES ($1, $2, $3, $4, $5, 1, 'example.com', 'Subject', 'Body', $6, now(), CASE WHEN $6 = 'sent' THEN now() ELSE NULL END) RETURNING id`,
      [orgId, campaign!.id, enrollmentId, contactId, mailbox!.id, status],
    );
    return m!.id;
  }
  async function addEvent(messageId: string, type: string) {
    await q.exec(`INSERT INTO grow_events (org_id, message_id, type) VALUES ($1, $2, $3)`, [orgId, messageId, type]);
  }

  // Fixture: 6 contacts covering every bucket.
  const verified1 = await addContact(`${emailPrefix}verified1@example.com`, 'valid');
  const verified2 = await addContact(`${emailPrefix}verified2@example.com`, 'valid');
  const unverified1 = await addContact(`${emailPrefix}unverified1@example.com`, null);
  const held1 = await addContact(`${emailPrefix}held1@example.com`, 'unknown');
  const bounced1 = await addContact(`${emailPrefix}bounced1@example.com`, 'valid');
  const removed1 = await addContact(`${emailPrefix}removed1@example.com`, 'risky');

  const eVerified1 = await addEnrollment(verified1, 'active');   // remaining
  const eVerified2 = await addEnrollment(verified2, 'completed'); // terminal
  await addEnrollment(unverified1, 'active');                     // remaining, unverified
  await addEnrollment(held1, 'held');                             // remaining, held
  const eBounced1 = await addEnrollment(bounced1, 'bounced');     // terminal
  await addEnrollment(removed1, 'removed');                       // removed

  const mVerified1 = await addMessage(eVerified1, verified1, 'sent');
  await addMessage(eVerified2, verified2, 'sent');
  const mBounced1 = await addMessage(eBounced1, bounced1, 'sent');
  await addEvent(mVerified1, 'click');
  await addEvent(mBounced1, 'bounce_hard');

  await q.exec(`INSERT INTO grow_suppressions (org_id, email, reason) VALUES ($1, $2, 'hard_bounce')`, [orgId, `${emailPrefix}removed1@example.com`]);

  return { campaignId: campaign!.id };
}

async function main() {
  console.log('Grow reports verification\n');

  const suffix = randomBytes(4).toString('hex');
  const orgAId = await withPlatform((q) => createOrg(q, `test-gr-a-${suffix}`, 'Test Reports Org A'));
  const orgBId = await withPlatform((q) => createOrg(q, `test-gr-b-${suffix}`, 'Test Reports Org B'));

  try {
    const { campaignId } = await withPlatform((q) => setupCampaignFixture(q, orgAId, 'Fixture Campaign', 'a-'));
    // Org B gets its own campaign too, with the same shape but distinct
    // emails, to prove isolation isn't just "org B has nothing".
    await withPlatform((q) => setupCampaignFixture(q, orgBId, 'Org B Campaign', 'b-'));

    console.log('-- contacts & sending buckets --');
    const report = await withPlatform((q) => getCampaignReport(q, campaignId));
    check('report found', !!report);
    check('contacts.total = 6', report!.contacts.total === 6, String(report!.contacts.total));
    check('contacts.verified = 3 (valid verdict)', report!.contacts.verified === 3, String(report!.contacts.verified));
    check('contacts.unverified = 1 (null verdict)', report!.contacts.unverified === 1, String(report!.contacts.unverified));
    check('contacts.held = 1', report!.contacts.held === 1, String(report!.contacts.held));
    check('contacts.suppressed = 1', report!.contacts.suppressed === 1, String(report!.contacts.suppressed));
    check('sending.sent = 3 messages', report!.sending.sent === 3, String(report!.sending.sent));
    check('sending.delivered is reported as untracked, never invented', report!.sending.delivered === null);
    check('sending.bouncedHard = 1', report!.sending.bouncedHard === 1, String(report!.sending.bouncedHard));
    check('sending.remaining = 3 (active + held)', report!.sending.remaining === 3, String(report!.sending.remaining));
    check('sending.removed = 1', report!.sending.removed === 1, String(report!.sending.removed));
    check('sending.terminal = 2 (completed + bounced)', report!.sending.terminal === 2, String(report!.sending.terminal));

    console.log('\n-- reconciliation invariant: terminal + remaining + removed = total --');
    const sum = report!.sending.terminal + report!.sending.remaining + report!.sending.removed;
    check('reconciles against the real aggregation queries', sum === report!.contacts.total, `${sum} vs ${report!.contacts.total}`);

    console.log('\n-- why paused/slow --');
    check('flags the unverified contact', report!.whyPausedOrSlow.some((r) => r.includes('waiting on email verification')));
    check('flags the held contact', report!.whyPausedOrSlow.some((r) => r.includes('held')));

    console.log('\n-- mailbox health does not crash with a real mailbox present --');
    check('mailboxHealth has one entry', report!.mailboxHealth.length === 1, String(report!.mailboxHealth.length));

    console.log('\n-- org summary --');
    const summary = await withPlatform((q) => getOrgSummary(q, orgAId));
    check('summary has exactly org A\'s one campaign', summary.campaigns.length === 1, String(summary.campaigns.length));
    check('summary totals.contacts matches the campaign report', summary.totals.contacts === report!.contacts.total);
    check('summary totals.sent matches the campaign report', summary.totals.sent === report!.sending.sent);

    console.log('\n-- cross-org isolation --');
    const orgBSeesOrgACampaign = await withTenant({ orgId: orgBId, userId: null, isStaff: false }, (q) => getCampaignReport(q, campaignId));
    // getCampaignReport itself doesn't filter by caller org — it's an
    // org-scoped route param lookup — so the real isolation guarantee is
    // enforced by RLS on the underlying tables: under org B's tenant
    // context, every bucket for org A's campaign must read as empty/zero,
    // not actually leak org A's rows.
    check(
      'under org B\'s RLS context, org A\'s campaign reads as empty, not leaked',
      orgBSeesOrgACampaign === null || orgBSeesOrgACampaign.contacts.total === 0,
    );

    const orgBCsv = await withPlatform((q) => getContactRowsForCsv(q, orgBId));
    check('org B\'s CSV rows never include org A\'s fixture emails', !orgBCsv.some((r) => r.email.startsWith('a-')));
    check('org B\'s CSV does include its own fixture emails', orgBCsv.some((r) => r.email === 'b-verified1@example.com'));
    const orgACsv = await withPlatform((q) => getContactRowsForCsv(q, orgAId));
    check('org A\'s CSV includes its own fixture emails', orgACsv.some((r) => r.email === 'a-verified1@example.com'));
    check('org A\'s CSV never includes org B\'s fixture emails', !orgACsv.some((r) => r.email.startsWith('b-')));
    check('CSV verification column reflects the real verdict', orgACsv.find((r) => r.email === 'a-verified1@example.com')?.verification === 'valid');
  } finally {
    await withPlatform(async (q) => {
      await q.exec(`DELETE FROM organizations WHERE id = $1`, [orgAId]);
      await q.exec(`DELETE FROM organizations WHERE id = $1`, [orgBId]);
    });
    await shutdown();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
