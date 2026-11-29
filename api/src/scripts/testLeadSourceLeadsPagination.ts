/**
 * Venturelyx :: LeadSource leads pagination — repeatable verification
 * script, same convention as testLeadSource.ts.
 *
 *   node dist/scripts/testLeadSourceLeadsPagination.js
 *
 * Covers the fix for a real bug: GET /leadsource/leads used a flat
 * LIMIT 1000 with no offset and no total count — silently truncating
 * anything past the first 1000 leads, with no way for the owner to see
 * more or even know more existed. Exercises the exact SQL shape the
 * route now uses (LIMIT/OFFSET backed by migration
 * 045_leadsource_leads_pagination.sql's new index, plus a COUNT(*) for
 * the total) directly against leadsource_lead_detail, since that's an
 * INNER JOIN onto leadsource_raw_records — this reuses existing real raw
 * records (the app role has no INSERT there, by design) rather than
 * fabricating any.
 */
import { randomBytes } from 'node:crypto';
import { withPlatform, withTenant, shutdown, type Querier } from '../lib/db.js';

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function createTestOrg(q: Querier, name: string): Promise<string> {
  const org = await q.one<{ id: string }>(
    `INSERT INTO organizations (slug, name, status, modules) VALUES ($1, $2, 'active', '{"leadsource": true}'::jsonb) RETURNING id`,
    [`test-${randomBytes(4).toString('hex')}`, name],
  );
  return org!.id;
}

async function fetchPage(q: Querier, page: number, pageSize: number) {
  const rows = await q.rows<{ id: string }>(
    `SELECT id FROM leadsource_lead_detail
      WHERE org_id = app.current_org()
      ORDER BY first_seen_at DESC
      LIMIT $1 OFFSET $2`,
    [pageSize, (page - 1) * pageSize],
  );
  const { total } = (await q.one<{ total: number }>(
    `SELECT count(*)::int AS total FROM leadsource_lead_detail WHERE org_id = app.current_org()`,
  ))!;
  return { rows, total };
}

async function main() {
  console.log('LeadSource leads pagination verification\n');

  const PAGE_SIZE = 5;
  const FIXTURE_COUNT = 12; // spans 3 pages at PAGE_SIZE=5 (5 + 5 + 2)

  const orgId = await withPlatform((q) => createTestOrg(q, 'LeadSource Pagination Test Org'));
  try {
    const existingRaw = await withPlatform((q) =>
      q.rows<{ source_id: string }>(
        `SELECT source_id FROM leadsource_raw_records WHERE source = 'fl_sunbiz_cor' LIMIT $1`,
        [FIXTURE_COUNT],
      ),
    );
    if (existingRaw.length < FIXTURE_COUNT) {
      console.log(`  SKIP — need ${FIXTURE_COUNT} real leadsource_raw_records rows, only found ${existingRaw.length}`);
      return;
    }

    await withTenant({ orgId, userId: null, isStaff: false }, async (q) => {
      for (const r of existingRaw) {
        await q.exec(
          `INSERT INTO leadsource_leads (org_id, source, source_id) VALUES (app.current_org(), 'fl_sunbiz_cor', $1)`,
          [r.source_id],
        );
      }
    });

    const page1 = await withTenant({ orgId, userId: null, isStaff: false }, (q) => fetchPage(q, 1, PAGE_SIZE));
    const page2 = await withTenant({ orgId, userId: null, isStaff: false }, (q) => fetchPage(q, 2, PAGE_SIZE));
    const page3 = await withTenant({ orgId, userId: null, isStaff: false }, (q) => fetchPage(q, 3, PAGE_SIZE));

    check('total reflects every fixture row, not just one page', page1.total === FIXTURE_COUNT, `got ${page1.total}`);
    check('page 1 returns exactly page_size rows', page1.rows.length === PAGE_SIZE);
    check('page 2 returns exactly page_size rows', page2.rows.length === PAGE_SIZE);
    check('page 3 returns the remainder (12 - 5 - 5 = 2)', page3.rows.length === FIXTURE_COUNT - 2 * PAGE_SIZE, `got ${page3.rows.length}`);

    const allIds = [...page1.rows, ...page2.rows, ...page3.rows].map((r) => r.id);
    check('no lead appears on two different pages', new Set(allIds).size === allIds.length);
    check('every fixture lead is accounted for across all pages', allIds.length === FIXTURE_COUNT);

    // The index itself (045_leadsource_leads_pagination.sql) is what makes
    // this "stay fast" at real scale — not re-asserted here via EXPLAIN,
    // since the planner reasonably prefers a sequential scan over any
    // index on a fixture this small regardless of which indexes exist;
    // confirming the index exists at all is enough, correctness above
    // is what actually matters for pagination.
    const indexExists = await withPlatform((q) =>
      q.one<{ exists: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'leadsource_leads_org_first_seen_idx') AS exists`,
      ),
    );
    check('the (org_id, first_seen_at) index this pagination relies on actually exists', indexExists?.exists === true);
  } finally {
    await withPlatform((q) => q.exec(`DELETE FROM organizations WHERE id = $1`, [orgId]));
    await shutdown();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
