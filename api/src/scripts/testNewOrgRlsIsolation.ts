/**
 * Venturelyx :: RLS cross-org isolation verification for a brand-new org,
 * same convention as the other test*.ts scripts. Directly exercises
 * Postgres row-level security via withTenant — no HTTP, no session
 * needed, since RLS is enforced at the database layer regardless of how
 * the query arrived there. A new org (freshly "registered", same shape
 * POST /orgs produces) should get zero rows back for every query against
 * another real org's data (Amber Cove, which has real parties/deals/
 * seo_sites/leadsource_leads), no matter what it asks for by id.
 */
import { randomBytes } from 'node:crypto';
import { withPlatform, withTenant, shutdown, type Querier } from '../lib/db.js';

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

const AMBER_COVE_ORG_ID = '969e909c-3aab-4d6c-b312-7716487cddc7';

async function main() {
  console.log('New-org RLS isolation verification (target: amber-cove-6555e3)\n');

  const suffix = randomBytes(4).toString('hex');
  const newOrgId = await withPlatform((q) =>
    q.one<{ id: string }>(
      `INSERT INTO organizations (slug, name, status, modules) VALUES ($1, $2, 'onboarding', '{}'::jsonb) RETURNING id`,
      [`test-rls-${suffix}`, 'Test RLS Isolation Org'],
    ).then((r) => r!.id));

  try {
    // Real ids from Amber Cove's own data — a party, a deal, a site.
    // Sequential, not Promise.all: one pg Client can't run concurrent
    // queries safely.
    const [amberParty, amberDeal, amberSite] = await withPlatform(async (q) => [
      await q.one<{ id: string }>(`SELECT id FROM parties WHERE org_id = $1 LIMIT 1`, [AMBER_COVE_ORG_ID]),
      await q.one<{ id: string }>(`SELECT id FROM deals WHERE org_id = $1 LIMIT 1`, [AMBER_COVE_ORG_ID]),
      await q.one<{ id: string }>(`SELECT id FROM seo_sites WHERE org_id = $1 LIMIT 1`, [AMBER_COVE_ORG_ID]),
    ]);
    check('found a real Amber Cove party/deal/site to target', !!(amberParty && amberDeal && amberSite));

    const run = <T>(fn: (q: Querier) => Promise<T>) =>
      withTenant({ orgId: newOrgId, userId: null, isStaff: false }, fn);

    console.log('\n-- unscoped reads (no WHERE org_id at all) --');
    check('SELECT * FROM parties (no filter) returns nothing from Amber Cove',
      (await run((q) => q.rows(`SELECT id FROM parties`))).length === 0);
    check('SELECT * FROM deals (no filter) returns nothing from Amber Cove',
      (await run((q) => q.rows(`SELECT id FROM deals`))).length === 0);
    check('SELECT * FROM grow_campaigns (no filter) returns nothing from Amber Cove',
      (await run((q) => q.rows(`SELECT id FROM grow_campaigns`))).length === 0);
    check('SELECT * FROM seo_sites (no filter) returns nothing from Amber Cove',
      (await run((q) => q.rows(`SELECT id FROM seo_sites`))).length === 0);
    check('SELECT * FROM leadsource_leads (no filter) returns nothing from Amber Cove — 2046 real rows exist',
      (await run((q) => q.rows(`SELECT id FROM leadsource_leads`))).length === 0);

    console.log("\n-- direct lookups by Amber Cove's own real ids --");
    check("SELECT ... WHERE id = <amber's party id> finds nothing",
      !(await run((q) => q.one(`SELECT id FROM parties WHERE id = $1`, [amberParty!.id]))));
    check("SELECT ... WHERE id = <amber's deal id> finds nothing",
      !(await run((q) => q.one(`SELECT id FROM deals WHERE id = $1`, [amberDeal!.id]))));
    check("SELECT ... WHERE id = <amber's site id> finds nothing",
      !(await run((q) => q.one(`SELECT id FROM seo_sites WHERE id = $1`, [amberSite!.id]))));

    console.log("\n-- explicitly asking for Amber Cove's org_id anyway --");
    check('SELECT ... WHERE org_id = <amber cove id> on parties finds nothing (RLS wins over the WHERE clause)',
      (await run((q) => q.rows(`SELECT id FROM parties WHERE org_id = $1`, [AMBER_COVE_ORG_ID]))).length === 0);
    check('SELECT ... WHERE org_id = <amber cove id> on deals finds nothing',
      (await run((q) => q.rows(`SELECT id FROM deals WHERE org_id = $1`, [AMBER_COVE_ORG_ID]))).length === 0);
    check('SELECT ... WHERE org_id = <amber cove id> on leadsource_leads finds nothing',
      (await run((q) => q.rows(`SELECT id FROM leadsource_leads WHERE org_id = $1`, [AMBER_COVE_ORG_ID]))).length === 0);

    console.log('\n-- control: the new org CAN read its own (empty) data --');
    check('the new org sees zero of its own parties (none created yet) without erroring',
      (await run((q) => q.rows(`SELECT id FROM parties`))).length === 0);
  } finally {
    await withPlatform((q) => q.exec(`DELETE FROM organizations WHERE id = $1`, [newOrgId]));
    await shutdown();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
