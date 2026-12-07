/**
 * Venturelyx :: admin org-delete verification script, same convention as
 * the other test*.ts scripts. Calls lib/orgDelete.ts's deleteOrganization()
 * directly against the DB rather than through HTTP — that's the same
 * function routes/admin.ts's POST /admin/organizations/:id/delete and
 * deleteThreeTwentyOneInc.ts both call, so this exercises the real code
 * path. Only requireStaffOrNotFound (the route's own auth check,
 * unchanged and already covered by every other admin route) is skipped
 * — hitting that for real would mean minting a session for a staff
 * account, which is its own kind of risk this script has no business
 * taking on.
 */
import { randomBytes } from 'node:crypto';
import { withPlatform, shutdown, type Querier } from '../lib/db.js';
import { deleteOrganization } from '../lib/orgDelete.js';
import { HttpError } from '../plugins/context.js';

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

async function rowCounts(q: Querier, orgId: string): Promise<Record<string, number>> {
  const tables = await q.rows<{ table_name: string }>(
    `SELECT table_name FROM information_schema.columns
      WHERE column_name = 'org_id' AND table_schema = 'public' ORDER BY table_name`,
  );
  const counts: Record<string, number> = {};
  for (const { table_name } of tables) {
    const row = await q.one<{ n: string }>(`SELECT count(*)::text AS n FROM "${table_name}" WHERE org_id = $1`, [orgId]);
    const n = Number(row!.n);
    if (n > 0) counts[table_name] = n;
  }
  return counts;
}

const TEST_ACTOR = { actorUserId: null, actorType: 'test_script', actorLabel: 'testAdminDeleteOrg.ts', ip: null };

async function main() {
  console.log('Admin org-delete verification\n');

  const suffix = randomBytes(4).toString('hex');
  const orgASlug = `test-del-a-${suffix}`;
  const orgAId = await withPlatform((q) => createOrg(q, orgASlug, 'Test Delete Org A'));
  const orgBSlug = `test-del-b-${suffix}`;
  const orgBId = await withPlatform((q) => createOrg(q, orgBSlug, 'Test Delete Org B'));

  try {
    await withPlatform(async (q) => {
      const party = await q.one<{ id: string }>(
        `INSERT INTO parties (org_id, display_name, is_lead, custom) VALUES ($1, 'Test Party', true, '{}'::jsonb) RETURNING id`, [orgAId],
      );
      await q.exec(`INSERT INTO party_contacts (org_id, party_id, channel, value) VALUES ($1, $2, 'email', 'a@example.com')`, [orgAId, party!.id]);
    });

    await withPlatform((q) =>
      q.exec(
        `INSERT INTO billing_subscriptions (org_id, stripe_subscription_id, status, price_lookup_keys)
         VALUES ($1, $2, 'active', '{platform_monthly}')`,
        [orgBId, `sub_test_${suffix}`],
      ));

    console.log('-- wrong confirmSlug is refused (400) --');
    let wrongSlugRejected = false;
    try {
      await withPlatform((q) => deleteOrganization(q, orgAId, 'not-the-right-slug', TEST_ACTOR));
    } catch (err) {
      wrongSlugRejected = err instanceof HttpError && err.statusCode === 400 && err.code === 'slug_mismatch';
    }
    check('wrong confirmSlug throws 400 slug_mismatch', wrongSlugRejected);
    const orgAStillThereAfterWrongSlug = await withPlatform((q) => q.one(`SELECT 1 FROM organizations WHERE id = $1`, [orgAId]));
    check('org A untouched after the rejected attempt', !!orgAStillThereAfterWrongSlug);

    console.log('\n-- active/trialing subscription is refused (409) --');
    let activeSubRejected = false;
    try {
      await withPlatform((q) => deleteOrganization(q, orgBId, orgBSlug, TEST_ACTOR));
    } catch (err) {
      activeSubRejected = err instanceof HttpError && err.statusCode === 409 && err.code === 'active_subscription';
    }
    check('org B (active subscription) throws 409 active_subscription', activeSubRejected);
    const orgBStillThere = await withPlatform((q) => q.one(`SELECT 1 FROM organizations WHERE id = $1`, [orgBId]));
    check('org B was never touched', !!orgBStillThere);

    console.log('\n-- a real delete, with the right slug --');
    const preCounts = await withPlatform((q) => rowCounts(q, orgAId));
    check('org A has parties/party_contacts rows before delete', preCounts.parties === 1 && preCounts.party_contacts === 1, JSON.stringify(preCounts));

    const result = await withPlatform((q) => deleteOrganization(q, orgAId, orgASlug, TEST_ACTOR));
    check('deleteOrganization returned a result, not null', result !== null);
    check('result reports the parties/party_contacts rows removed', result?.rowCounts.parties === 1 && result?.rowCounts.party_contacts === 1, JSON.stringify(result?.rowCounts));

    const postCounts = await withPlatform((q) => rowCounts(q, orgAId));
    check('org A has zero rows left anywhere after delete', Object.keys(postCounts).length === 0, JSON.stringify(postCounts));

    const orgAGone = await withPlatform((q) => q.one(`SELECT 1 FROM organizations WHERE id = $1`, [orgAId]));
    check('org A row itself is gone', !orgAGone);

    const auditSurvived = await withPlatform((q) =>
      q.one<{ diff: { org_id: string }; actor_label: string }>(
        `SELECT diff, actor_label FROM audit_log WHERE action = 'admin.organization.delete' AND org_id IS NULL AND diff->>'org_id' = $1`,
        [orgAId],
      ));
    check('the audit entry survived the delete (org_id NULL, not cascaded)', auditSurvived?.diff?.org_id === orgAId);
    check('the audit entry carries the actor_label', auditSurvived?.actor_label === TEST_ACTOR.actorLabel);

    console.log('\n-- deleting an already-gone org returns null, not an error --');
    const secondAttempt = await withPlatform((q) => deleteOrganization(q, orgAId, orgASlug, TEST_ACTOR));
    check('deleting a non-existent org returns null', secondAttempt === null);
  } finally {
    // audit_log is append-only for the app role (REVOKE UPDATE, DELETE —
    // 001_platform_core.sql) — by design, same as every real admin
    // action's trail, so the test rows this run wrote are left in place.
    await withPlatform(async (q) => {
      await q.exec(`DELETE FROM organizations WHERE id = $1`, [orgAId]); // no-op if already deleted above
      await q.exec(`DELETE FROM organizations WHERE id = $1`, [orgBId]);
    });
    await shutdown();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
