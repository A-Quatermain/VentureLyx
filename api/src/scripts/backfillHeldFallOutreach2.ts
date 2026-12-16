/**
 * Venturelyx :: one-off backfill for Fall OutReach 2's pre-existing
 * backlog — not a test, mutates real enrollment data.
 *
 *   node dist/scripts/backfillHeldFallOutreach2.js            # dry run — logs the count, changes nothing
 *   node dist/scripts/backfillHeldFallOutreach2.js --live     # the real thing
 *
 * growEnroll.ts now starts a new enrollment 'held' instead of 'active'
 * unless the contact's email_verify_verdict is a confident 'valid' — but
 * that only governs enrollments created from here on. Fall OutReach 2's
 * 2,660 'active' enrollments all predate that fix and were never swept
 * retroactively; see the commit that adds this script for the audit that
 * found them. growScheduler.ts's dueEnrollments() now also refuses to
 * send to a non-'valid'-verdict enrollment unless it's been through
 * "Release held" (057_grow_enrollment_release_tracking.sql's
 * released_at), so this backfill is belt-and-braces, not the only thing
 * standing between this backlog and a resumed campaign — but 'held' is
 * still the honest state for contacts nobody has actually verified.
 *
 * Idempotent: the WHERE clause only ever matches 'active' rows, so a
 * second run (dry or live) always finds 0 candidates once the first
 * live run has moved them to 'held'.
 */
import { withPlatform, shutdown, type Querier } from '../lib/db.js';

const CAMPAIGN_ID = '677bac82-8cc7-43ee-a511-6219ac864f87'; // Fall OutReach 2, CampusPath
const live = process.argv.includes('--live');

interface Candidate {
  enrollment_id: string;
  verdict: string | null;
}

async function main() {
  console.log('Fall OutReach 2 — backfill active+non-valid-verdict enrollments to held\n');

  const candidates = await withPlatform((q: Querier) =>
    q.rows<Candidate>(
      `SELECT e.id AS enrollment_id, gc.email_verify_verdict AS verdict
         FROM grow_enrollments e
         JOIN grow_contacts gc ON gc.id = e.contact_id
        WHERE e.campaign_id = $1
          AND e.state = 'active'
          AND (gc.email_verify_verdict IS NULL OR gc.email_verify_verdict != 'valid')`,
      [CAMPAIGN_ID],
    ));

  const byVerdict = new Map<string, number>();
  for (const c of candidates) {
    const key = c.verdict ?? 'null';
    byVerdict.set(key, (byVerdict.get(key) ?? 0) + 1);
  }

  console.log(`Found ${candidates.length} active enrollment(s) with a non-valid verdict:`);
  for (const [verdict, n] of byVerdict) console.log(`  ${verdict}: ${n}`);

  if (!live) {
    console.log('\nDRY RUN — nothing changed. Re-run with --live to apply.');
    return;
  }

  if (candidates.length === 0) {
    console.log('\nNothing to do.');
    return;
  }

  const ids = candidates.map((c) => c.enrollment_id);
  const updated = await withPlatform((q) =>
    q.exec(
      `UPDATE grow_enrollments SET state = 'held', updated_at = now()
        WHERE id = ANY($1) AND state = 'active'`,
      [ids],
    ));

  await withPlatform((q) =>
    q.exec(
      `INSERT INTO audit_log (org_id, actor_user, actor_type, actor_label, action, entity_type, entity_id, diff)
       SELECT org_id, NULL, 'system', 'backfillHeldFallOutreach2.ts', 'grow_enrollments.backfilled_held',
              'grow_campaigns', $1, $2::jsonb
         FROM grow_campaigns WHERE id = $1`,
      [CAMPAIGN_ID, JSON.stringify({ candidates: candidates.length, updated, byVerdict: Object.fromEntries(byVerdict) })],
    ));

  console.log(`\nLIVE — moved ${updated} enrollment(s) to held, logged to audit_log.`);
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => shutdown());
