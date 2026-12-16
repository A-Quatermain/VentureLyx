/**
 * Venturelyx :: one-off operational script for the Fall OutReach
 * "small restart" — not a test, mutates real campaign/contact data and
 * spends real ZeroBounce credits. Run once.
 *
 * Scope: the 58 active enrollments in Fall OutReach (CampusPath), all
 * stuck since September on the chain-gate bug fixed in growScheduler.ts
 * (see that commit). There is no set of 86 to pick from — this IS the
 * complete pool, so every one of them gets verified, not a ranked subset.
 *
 * verifyBatch() (lib/growEmailVerify.ts) is the same function the import
 * pipeline uses — reused as-is rather than re-implementing the ZeroBounce
 * call. Outcome routing:
 *   valid            -> stays 'active' (eligible to send once the gate
 *                        fix + a grow-worker restart are both live)
 *   risky / unknown   -> moved to 'held' (paused, not removed — "stays
 *                        paused" per the brief, distinct from a real bounce)
 *   invalid and every other null-verdict reason (spamtrap, abuse,
 *   do_not_mail, disposable, no_mx)
 *                     -> moved to 'removed' + added to grow_suppressions
 *                        (reason 'hard_bounce' — ZeroBounce invalid is as
 *                        good as a guaranteed bounce, no point risking one)
 */
import { withPlatform, type Querier } from '../lib/db.js';
import { verifyBatch } from '../lib/growEmailVerify.js';

const CAMPAIGN_ID = 'd90ae8eb-5dc7-411a-8632-dbb6fd43873d'; // Fall OutReach, CampusPath

interface ActiveContact {
  enrollment_id: string;
  contact_id: string;
  email: string;
  recipient_domain: string;
  tier: string | null;
}

async function main() {
  console.log('Fall OutReach — verify + reconcile the 58 stuck active enrollments\n');

  const contacts = await withPlatform((q: Querier) =>
    q.rows<ActiveContact>(
      `SELECT e.id AS enrollment_id, c.id AS contact_id, c.email, c.recipient_domain, c.tier
         FROM grow_enrollments e
         JOIN grow_contacts c ON c.id = e.contact_id
        WHERE e.campaign_id = $1 AND e.state = 'active'
        ORDER BY c.tier, c.email`,
      [CAMPAIGN_ID],
    ));

  console.log(`Found ${contacts.length} active enrollments to verify.\n`);
  if (contacts.length === 0) return;

  // Historical one-off (already run) — null here since verifyBatch() no
  // longer reads a global ZeroBounce key; there's no org-key lookup wired
  // into this script and it isn't meant to run again.
  const outcomes = await verifyBatch(
    contacts.map((c) => ({ email: c.email, recipient_domain: c.recipient_domain })), null,
  );

  const buckets = { valid: [] as ActiveContact[], held: [] as ActiveContact[], removed: [] as ActiveContact[] };
  const reasonCounts = new Map<string, number>();

  for (const contact of contacts) {
    const outcome = outcomes.get(contact.email.toLowerCase());
    const verdict = outcome?.verdict ?? null;
    const reason = outcome?.reason ?? 'verification_failed';
    reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);

    await withPlatform((q) =>
      q.exec(
        `UPDATE grow_contacts SET email_verify_verdict = $2, email_verify_reason = $3, updated_at = now() WHERE id = $1`,
        [contact.contact_id, verdict, reason],
      ));

    if (verdict === 'valid') {
      buckets.valid.push(contact);
    } else if (verdict === 'risky' || verdict === 'unknown') {
      buckets.held.push(contact);
      await withPlatform((q) =>
        q.exec(`UPDATE grow_enrollments SET state = 'held', updated_at = now() WHERE id = $1`, [contact.enrollment_id]));
    } else {
      buckets.removed.push(contact);
      await withPlatform((q) =>
        q.exec(`UPDATE grow_enrollments SET state = 'removed', updated_at = now() WHERE id = $1`, [contact.enrollment_id]));
      await withPlatform((q) =>
        q.exec(
          `INSERT INTO grow_suppressions (org_id, email, reason, campaign_id)
           SELECT org_id, $2, 'hard_bounce', $3 FROM grow_contacts WHERE id = $1
           ON CONFLICT (org_id, email) DO NOTHING`,
          [contact.contact_id, contact.email.toLowerCase(), CAMPAIGN_ID],
        ));
    }
  }

  console.log('-- verdict reasons --');
  for (const [reason, n] of reasonCounts) console.log(`  ${reason}: ${n}`);

  console.log('\n-- outcome --');
  console.log(`  valid (stays active, eligible once the gate fix + worker restart are live): ${buckets.valid.length}`);
  console.log(`  risky/unknown (moved to 'held' — paused, not sent): ${buckets.held.length}`);
  console.log(`  invalid/other (moved to 'removed' + suppressed): ${buckets.removed.length}`);

  // "small restart, low daily cap" — Fall OutReach's own daily_target,
  // scoped to this campaign only (grow_campaigns.daily_target), plus a
  // fresh breaker rearm so the rolling bounce/complaint window starts
  // clean for this batch, same as the existing manual "resume from pause"
  // handler (routes/grow.ts) does.
  const LOW_DAILY_CAP = 10;
  await withPlatform((q) =>
    q.exec(
      `UPDATE grow_campaigns SET daily_target = $2, breaker_armed_at = now(), updated_at = now() WHERE id = $1`,
      [CAMPAIGN_ID, LOW_DAILY_CAP],
    ));
  console.log(`\nFall OutReach daily_target set to ${LOW_DAILY_CAP}, breaker rearmed.`);
}

main().catch((err) => { console.error(err); process.exit(1); });
