/**
 * Venturelyx :: verifies growScheduler.ts's dueEnrollments() gate-release
 * fix — 'unsubscribed' added to the states that release a rank-2 contact
 * gated on a rank-1 contact (009_grow.sql's chain gate). Found live on
 * Fall OutReach (CampusPath): 58 rank-2 enrollments stuck since September
 * because their rank-1 gating contact had unsubscribed, which the old
 * query's release list (completed/bounced/failed/removed) didn't
 * recognize as "gone quiet." Same convention as the other test*.ts
 * scripts — runs the query's own SQL against throwaway fixtures rather
 * than importing dueEnrollments() (file-local, not exported).
 */
import { randomBytes } from 'node:crypto';
import { withPlatform, shutdown, type Querier } from '../lib/db.js';

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

// Exact copy of the EXISTS clause in growScheduler.ts's dueEnrollments(),
// parameterized so this test can flip it to the old, buggy state list and
// prove the new one actually changes the result, not just that *a* query
// returns something.
function dueQuery(releaseStates: string) {
  return `
    SELECT e.id FROM grow_enrollments e
     WHERE e.campaign_id = $1
       AND e.state = 'active'
       AND e.next_eligible_at <= now()
       AND (e.gated_on_contact_id IS NULL
            OR EXISTS (
              SELECT 1 FROM grow_enrollments g
               WHERE g.contact_id = e.gated_on_contact_id
                 AND g.campaign_id = e.campaign_id
                 AND g.state IN (${releaseStates})))`;
}
const OLD_RELEASE_STATES = `'completed','bounced','failed','removed'`;
const NEW_RELEASE_STATES = `'completed','bounced','unsubscribed','failed','removed'`;

async function main() {
  console.log('Grow chain-gate release verification\n');

  const suffix = randomBytes(4).toString('hex');
  const orgId = await withPlatform((q) =>
    q.one<{ id: string }>(
      `INSERT INTO organizations (slug, name, status, modules) VALUES ($1, 'Test Gate Org', 'active', '{}'::jsonb) RETURNING id`,
      [`test-gate-${suffix}`],
    ).then((r) => r!.id));

  try {
    const campaignId = await withPlatform((q) =>
      q.one<{ id: string }>(
        `INSERT INTO grow_campaigns (org_id, name) VALUES ($1, 'Test Campaign') RETURNING id`, [orgId],
      ).then((r) => r!.id));

    const [rank1Id, rank2Id] = await withPlatform(async (q) => [
      await q.one<{ id: string }>(
        `INSERT INTO grow_contacts (org_id, email, recipient_domain, contact_rank)
         VALUES ($1, 'rank1@example.com', 'example.com', 1) RETURNING id`, [orgId],
      ).then((r) => r!.id),
      await q.one<{ id: string }>(
        `INSERT INTO grow_contacts (org_id, email, recipient_domain, contact_rank)
         VALUES ($1, 'rank2@example.com', 'example.com', 2) RETURNING id`, [orgId],
      ).then((r) => r!.id),
    ]);

    await withPlatform((q) =>
      q.exec(
        `INSERT INTO grow_enrollments (org_id, campaign_id, contact_id, state) VALUES ($1, $2, $3, 'unsubscribed')`,
        [orgId, campaignId, rank1Id],
      ));
    const rank2EnrollmentId = await withPlatform((q) =>
      q.one<{ id: string }>(
        `INSERT INTO grow_enrollments (org_id, campaign_id, contact_id, state, gated_on_contact_id)
         VALUES ($1, $2, $3, 'active', $4) RETURNING id`,
        [orgId, campaignId, rank2Id, rank1Id],
      ).then((r) => r!.id));

    const oldResult = await withPlatform((q) => q.rows(dueQuery(OLD_RELEASE_STATES), [campaignId]));
    check(
      'OLD release list (no unsubscribed): rank-2 stays stuck — reproduces the live bug',
      oldResult.length === 0,
    );

    const newResult = await withPlatform((q) => q.rows<{ id: string }>(dueQuery(NEW_RELEASE_STATES), [campaignId]));
    check(
      'NEW release list (with unsubscribed): rank-2 is now due',
      newResult.length === 1 && newResult[0]!.id === rank2EnrollmentId,
    );
  } finally {
    await withPlatform((q) => q.exec(`DELETE FROM organizations WHERE id = $1`, [orgId]));
    await shutdown();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
