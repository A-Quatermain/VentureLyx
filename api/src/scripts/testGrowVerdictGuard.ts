/**
 * Venturelyx :: verifies growScheduler.ts's dueEnrollments() send-time
 * verdict guard — an 'active' enrollment only sends if its contact's
 * email_verify_verdict is 'valid', or it's been through "Release held"
 * (057_grow_enrollment_release_tracking.sql's released_at). Added
 * because growEnroll.ts's held-vs-active assignment only governs new
 * enrollments; a pre-existing 'active' backlog (Fall OutReach 2, before
 * backfillHeldFallOutreach2.ts), a manual DB edit, or a future bug could
 * all leave a non-'valid'-verdict enrollment sitting at 'active' — this
 * guard is what actually stops a send regardless of how that happened.
 *
 * Same convention as testGrowGateRelease.ts — runs the query's own SQL
 * against throwaway fixtures rather than importing dueEnrollments()
 * (file-local, not exported).
 */
import { randomBytes } from 'node:crypto';
import { withPlatform, shutdown, type Querier } from '../lib/db.js';

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

// Exact copy of growScheduler.ts's dueEnrollments() WHERE clause, minus
// the suppression/gating checks this test doesn't exercise.
const DUE_QUERY = `
  SELECT e.id FROM grow_enrollments e
   JOIN grow_contacts c ON c.id = e.contact_id
   WHERE e.campaign_id = $1
     AND e.state = 'active'
     AND (c.email_verify_verdict = 'valid' OR e.released_at IS NOT NULL)
     AND e.next_eligible_at <= now()`;

async function main() {
  console.log('Grow verdict-guard verification\n');

  const suffix = randomBytes(4).toString('hex');
  const orgId = await withPlatform((q) =>
    q.one<{ id: string }>(
      `INSERT INTO organizations (slug, name, status, modules) VALUES ($1, 'Test Verdict Org', 'active', '{}'::jsonb) RETURNING id`,
      [`test-verdict-${suffix}`],
    ).then((r) => r!.id));

  try {
    const campaignId = await withPlatform((q) =>
      q.one<{ id: string }>(
        `INSERT INTO grow_campaigns (org_id, name) VALUES ($1, 'Test Campaign') RETURNING id`, [orgId],
      ).then((r) => r!.id));

    async function makeContactEnrollment(
      q: Querier, email: string, verdict: string | null, releasedAt: 'now()' | null,
    ): Promise<string> {
      const contactId = await q.one<{ id: string }>(
        `INSERT INTO grow_contacts (org_id, email, recipient_domain, email_verify_verdict)
         VALUES ($1, $2, 'example.com', $3) RETURNING id`,
        [orgId, email, verdict],
      ).then((r) => r!.id);
      return q.one<{ id: string }>(
        `INSERT INTO grow_enrollments (org_id, campaign_id, contact_id, state, released_at)
         VALUES ($1, $2, $3, 'active', ${releasedAt ?? 'NULL'}) RETURNING id`,
        [orgId, campaignId, contactId],
      ).then((r) => r!.id);
    }

    const validId = await withPlatform((q) => makeContactEnrollment(q, 'valid@example.com', 'valid', null));
    const nullId = await withPlatform((q) => makeContactEnrollment(q, 'null@example.com', null, null));
    const riskyId = await withPlatform((q) => makeContactEnrollment(q, 'risky@example.com', 'risky', null));
    const releasedId = await withPlatform((q) => makeContactEnrollment(q, 'released@example.com', null, 'now()'));

    const due = await withPlatform((q) => q.rows<{ id: string }>(DUE_QUERY, [campaignId]));
    const dueIds = new Set(due.map((r) => r.id));

    check('valid verdict is due', dueIds.has(validId));
    check('null verdict (never verified) is held back', !dueIds.has(nullId));
    check('risky verdict is held back', !dueIds.has(riskyId));
    check('null verdict but explicitly released is due', dueIds.has(releasedId));
    check('exactly the valid + released enrollments are due, nothing else', due.length === 2,
      `got ${due.length}: ${[...dueIds].join(',')}`);
  } finally {
    await withPlatform((q) => q.exec(`DELETE FROM organizations WHERE id = $1`, [orgId]));
    await shutdown();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
