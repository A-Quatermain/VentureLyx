/**
 * Venturelyx :: admin org-delete verification script, same convention as
 * the other test*.ts scripts. Exercises the exact SQL the POST
 * /admin/organizations/:id/delete route runs (api/src/routes/admin.ts),
 * directly against the DB rather than through HTTP — this is deliberate:
 * hitting the route for real would require minting a session for a real
 * staff account, which is exactly the kind of auth-impersonation this
 * script has no business doing. What's new and needs verification here
 * is the SQL/business logic (confirmSlug semantics aren't server-side —
 * that's a UI-only guard — the active-subscription refusal, the dynamic
 * row-count sweep, the cascade actually removing everything, and the
 * audit entry surviving the delete), not requireStaffOrNotFound, which
 * is unchanged and already covered by every other admin route.
 */
import { randomBytes } from 'node:crypto';
import { withPlatform, shutdown, type Querier } from '../lib/db.js';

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

// Mirrors the route's own row-sweep: every table with an org_id column.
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

async function hasActiveOrTrialingSub(q: Querier, orgId: string): Promise<boolean> {
  const row = await q.one(
    `SELECT 1 FROM billing_subscriptions WHERE org_id = $1 AND status IN ('active', 'trialing')`, [orgId],
  );
  return !!row;
}

async function main() {
  console.log('Admin org-delete verification\n');

  const suffix = randomBytes(4).toString('hex');
  const orgAId = await withPlatform((q) => createOrg(q, `test-del-a-${suffix}`, 'Test Delete Org A'));
  const orgBId = await withPlatform((q) => createOrg(q, `test-del-b-${suffix}`, 'Test Delete Org B'));

  try {
    // Org A: give it real data across a few tables, like a real org would have.
    await withPlatform(async (q) => {
      const party = await q.one<{ id: string }>(
        `INSERT INTO parties (org_id, display_name, is_lead, custom) VALUES ($1, 'Test Party', true, '{}'::jsonb) RETURNING id`, [orgAId],
      );
      await q.exec(`INSERT INTO party_contacts (org_id, party_id, channel, value) VALUES ($1, $2, 'email', 'a@example.com')`, [orgAId, party!.id]);
    });

    // Org B: an active Stripe subscription — this is the refusal path.
    await withPlatform((q) =>
      q.exec(
        `INSERT INTO billing_subscriptions (org_id, stripe_subscription_id, status, price_lookup_keys)
         VALUES ($1, $2, 'active', '{platform_monthly}')`,
        [orgBId, `sub_test_${suffix}`],
      ));

    console.log('-- pre-delete row sweep finds org A\'s data --');
    const preCounts = await withPlatform((q) => rowCounts(q, orgAId));
    check('org A has parties rows', preCounts.parties === 1, JSON.stringify(preCounts));
    check('org A has party_contacts rows', preCounts.party_contacts === 1, JSON.stringify(preCounts));

    console.log('\n-- the route\'s own refusal check --');
    check('org B reports an active/trialing subscription (route would refuse)', await withPlatform((q) => hasActiveOrTrialingSub(q, orgBId)));
    check('org A reports no active/trialing subscription (route would proceed)', !(await withPlatform((q) => hasActiveOrTrialingSub(q, orgAId))));

    console.log('\n-- the delete itself, same statement the route runs --');
    await withPlatform(async (q) => {
      // Same audit shape auditAdmin() writes: org_id NULL, everything else in diff.
      await q.exec(
        `INSERT INTO audit_log (org_id, actor_user, actor_type, action, staff_mode, diff)
         VALUES (NULL, NULL, 'user', 'admin.organization.delete', true, $1::jsonb)`,
        [JSON.stringify({ org_id: orgAId, org_name: 'Test Delete Org A', org_slug: `test-del-a-${suffix}`, row_counts: preCounts })],
      );
      await q.exec(`DELETE FROM organizations WHERE id = $1`, [orgAId]);
    });

    const postCounts = await withPlatform((q) => rowCounts(q, orgAId));
    check('org A has zero rows left anywhere after delete', Object.keys(postCounts).length === 0, JSON.stringify(postCounts));

    const orgAGone = await withPlatform((q) => q.one(`SELECT 1 FROM organizations WHERE id = $1`, [orgAId]));
    check('org A row itself is gone', !orgAGone);

    const auditSurvived = await withPlatform((q) =>
      q.one<{ diff: { org_id: string } }>(
        `SELECT diff FROM audit_log WHERE action = 'admin.organization.delete' AND org_id IS NULL AND diff->>'org_id' = $1`,
        [orgAId],
      ));
    check('the audit entry survived the delete (org_id NULL, not cascaded)', auditSurvived?.diff?.org_id === orgAId);

    // Org B was never deleted — confirm it's still fully intact.
    const orgBStillThere = await withPlatform((q) => q.one(`SELECT 1 FROM organizations WHERE id = $1`, [orgBId]));
    check('org B (active subscription) was never touched', !!orgBStillThere);
  } finally {
    // audit_log is append-only for the app role (REVOKE UPDATE, DELETE —
    // 001_platform_core.sql) — by design, same as every real admin
    // action's trail, so the two test rows this run wrote are left in
    // place rather than cleaned up.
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
