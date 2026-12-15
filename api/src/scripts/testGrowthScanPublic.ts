/**
 * Venturelyx :: Growth Scan public funnel — repeatable smoke test.
 *
 *   node dist/scripts/testGrowthScanPublic.js
 *
 * Covers the API contract the fix for the /growth-scan/[id] 404 depends
 * on: GET /growth-scan/:id/summary must 404 for an id that was never a
 * scan, AND for an id belonging to a real org that just isn't a
 * 'prospect' anymore (the actual bug: a scan page that looks fine right
 * after creation but 404s later once nothing distinguishes "never
 * existed" from "converted past prospect" — this is what the web page's
 * notFound() check depends on getting right). No test framework in this
 * codebase — real HTTP against the real route, same convention as
 * testOperateIntake.ts, one disposable prospect org created and torn
 * down by this run.
 *
 * Deliberately does NOT exercise POST /growth-scan's own rate limit
 * (3/day per IP, real quota a live demo might need) — creates its one
 * test scan directly in the DB instead of through that endpoint.
 */
import { randomBytes } from 'node:crypto';
import { withPlatform, shutdown, type Querier } from '../lib/db.js';

const BASE_URL = process.env.GROWTH_SCAN_TEST_BASE_URL ?? 'http://127.0.0.1:3000/v1';

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function get(path: string): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${BASE_URL}${path}`);
  const json = await res.json().catch(() => ({})) as Record<string, unknown>;
  return { status: res.status, json };
}
async function post(path: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({})) as Record<string, unknown>;
  return { status: res.status, json };
}

async function main() {
  console.log(`Growth Scan public funnel smoke test — ${BASE_URL}\n`);

  let scanId!: string;
  let convertedOrgId!: string;
  try {
    await withPlatform(async (q: Querier) => {
      const slug = `test-scan-${randomBytes(4).toString('hex')}`;
      const org = await q.one<{ id: string }>(
        `INSERT INTO organizations (slug, name, website_url, status) VALUES ($1,$2,$3,'prospect') RETURNING id`,
        [slug, 'Smoke Test Scan Co', 'https://example.com'],
      );
      scanId = org!.id;
      await q.exec(
        `INSERT INTO pipelines (org_id, name, stages, is_default) VALUES ($1,'Growth Scan Funnel','[]'::jsonb,false)`,
        [scanId],
      );

      const converted = await q.one<{ id: string }>(
        `INSERT INTO organizations (slug, name, status) VALUES ($1,$2,'onboarding') RETURNING id`,
        [`test-converted-${randomBytes(4).toString('hex')}`, 'Smoke Test Converted Co'],
      );
      convertedOrgId = converted!.id;
    });

    // 1. A real, still-'prospect' scan: summary is reachable with no auth.
    const r1 = await get(`/growth-scan/${scanId}/summary`);
    check('real prospect scan -> 200', r1.status === 200, `got ${r1.status}`);
    check('status is pending or ready', r1.json.status === 'pending' || r1.json.status === 'ready', String(r1.json.status));

    // 2. An id that never existed at all -> 404, never 500.
    const neverExisted = '00000000-0000-0000-0000-000000000000';
    const r2 = await get(`/growth-scan/${neverExisted}/summary`);
    check('id that never existed -> 404', r2.status === 404, `got ${r2.status}`);

    // 3. An id that's a real org but converted past 'prospect' -> 404, the
    // same as "doesn't exist" (this is the case that actually broke the
    // web page: a scan that converted still has to 404, not 500/200).
    const r3 = await get(`/growth-scan/${convertedOrgId}/summary`);
    check('converted (non-prospect) org id -> 404', r3.status === 404, `got ${r3.status}`);

    // 4. A syntactically invalid id -> the API 400s (zod), which the web
    // page's own UUID_RE pre-check turns into a 404 before ever calling
    // this — verified here only to document that API-side contract.
    const r4 = await get(`/growth-scan/not-a-uuid/summary`);
    check('malformed id -> 400 from the API (page pre-filters these to 404)', r4.status === 400, `got ${r4.status}`);

    // 5. Unlock creates exactly one party+deal, and is idempotent.
    const email = `smoketest+${randomBytes(4).toString('hex')}@example.com`;
    const r5a = await post(`/growth-scan/${scanId}/unlock`, { email });
    check('unlock -> ok', r5a.status === 200 && r5a.json.ok === true, `got ${r5a.status} ${JSON.stringify(r5a.json)}`);
    const r5b = await post(`/growth-scan/${scanId}/unlock`, { email });
    check('second unlock (double-submit) -> still ok', r5b.status === 200 && r5b.json.ok === true);

    const deals = await withPlatform((q) =>
      q.rows<{ id: string }>(`SELECT id FROM deals WHERE org_id = $1`, [scanId]),
    );
    check('exactly one deal created despite the double unlock', deals.length === 1, `found ${deals.length}`);

    // 6. Converted org id -> unlock also 404s, not just the summary read.
    const r6 = await post(`/growth-scan/${convertedOrgId}/unlock`, { email });
    check('unlock on a converted org id -> 404', r6.status === 404, `got ${r6.status}`);
  } finally {
    await withPlatform(async (q) => {
      if (scanId) await q.exec(`DELETE FROM organizations WHERE id = $1`, [scanId]);
      if (convertedOrgId) await q.exec(`DELETE FROM organizations WHERE id = $1`, [convertedOrgId]);
    });
    await shutdown();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
