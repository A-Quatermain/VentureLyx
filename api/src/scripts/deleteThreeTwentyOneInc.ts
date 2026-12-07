/**
 * Venturelyx :: one-off, run once. Deletes Three 21 Inc.
 * (dcda709b-bb9c-40a1-8ef7-7c9efd6cabe0) server-side via the exact same
 * lib/orgDelete.ts function routes/admin.ts's POST /admin/organizations/
 * :id/delete calls — same guardrails (confirmSlug, active-subscription
 * refusal), same audit entry shape — run this way only because the admin
 * UI's delete button was stuck (never fired a request at all, confirmed
 * against the live api logs) and nobody on this session can mint a
 * staff browser session to drive the route over HTTP instead.
 *
 * Does NOT touch the Stripe customer (cus_VZSINIz1iWIQfT) — reported,
 * not removed, same as the route's own behavior.
 */
import { withPlatform } from '../lib/db.js';
import { deleteOrganization } from '../lib/orgDelete.js';

const ORG_ID = 'dcda709b-bb9c-40a1-8ef7-7c9efd6cabe0';
const CONFIRM_SLUG = 'three-21-inc-itlocalbiz-com';

async function main() {
  const result = await withPlatform((q) =>
    deleteOrganization(q, ORG_ID, CONFIRM_SLUG, {
      actorUserId: null,
      actorType: 'system',
      actorLabel: 'server-side script (deleteThreeTwentyOneInc.ts) — UI delete button non-responsive',
      ip: null,
    }));

  if (!result) {
    console.log('No such org — already gone.');
    return;
  }

  console.log('Deleted.');
  console.log('Row counts removed:', JSON.stringify(result.rowCounts, null, 2));
  console.log('Orphaned user ids (kept, just lost this membership):', result.orphanedUserIds);
  console.log('Stripe customer (untouched):', result.stripeCustomerId);
}

main().catch((err) => { console.error(err); process.exit(1); });
