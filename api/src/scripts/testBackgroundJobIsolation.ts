/**
 * Venturelyx :: cross-tenant isolation regression test for every per-org
 * background job, written after the real incident in
 * api/src/scripts/buildDailyCycle.ts (see that file's own comment and the
 * security audit that found it): a per-org loop that opens its
 * withTenant() with isStaff: true defeats RLS entirely, so a query with
 * no explicit org_id filter of its own (which every one of these signal
 * queries has, by design — see lib/buildActions.ts's header) returns
 * every org's rows, not just the one being processed.
 *
 * Seeds two real orgs, A and B, gives B every signal these jobs look
 * for (a stale deal, a waiting lead, a completed job with no review
 * request, an unreplied review, an open growth opportunity, a running
 * Grow campaign with a due contact, a proposed build_actions row), gives
 * A nothing, then runs each job scoped to A only and asserts A sees
 * zero of B's rows — reads or writes. A failure here means the exact
 * incident has recurred, in this job or a new one shaped like it.
 *
 *   node dist/scripts/testBackgroundJobIsolation.js
 */
import { randomBytes } from 'node:crypto';
import { withPlatform, withTenant, shutdown, type Querier } from '../lib/db.js';
import { runDailyCycleForOrg } from '../lib/buildActions.js';
import { planOrgCampaigns } from '../lib/growScheduler.js';

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function makeOrg(q: Querier, label: string): Promise<string> {
  const suffix = randomBytes(4).toString('hex');
  const row = await q.one<{ id: string }>(
    `INSERT INTO organizations (slug, name, status, modules) VALUES ($1, $2, 'active', '{"build":true,"grow":true}'::jsonb) RETURNING id`,
    [`test-isolation-${label}-${suffix}`, `Test Isolation Org ${label}`],
  );
  return row!.id;
}

// Every signal runDailyCycleForOrg and the dashboard's NBA counts look
// for, plus a running Grow campaign + due contact for planOrgCampaigns,
// plus a proposed build_actions row for the morning-digest count query.
async function seedSignals(q: Querier, orgId: string): Promise<{ dealId: string; campaignId: string }> {
  const party = await q.one<{ id: string }>(
    `INSERT INTO parties (org_id, display_name, is_lead, is_customer, lifecycle, reply_tag, first_seen_at)
     VALUES ($1, 'Seed Contact', true, true, 'working', NULL, now() - interval '20 days') RETURNING id`,
    [orgId],
  );
  const partyId = party!.id;

  await q.exec(
    `INSERT INTO timeline_events (org_id, party_id, event_type, title) VALUES ($1, $2, 'grow.reply', 'Seed reply')`,
    [orgId, partyId],
  );

  const deal = await q.one<{ id: string }>(
    `INSERT INTO deals (org_id, party_id, title, status, updated_at) VALUES ($1, $2, 'Seed stale deal', 'open', now() - interval '30 days') RETURNING id`,
    [orgId, partyId],
  );

  await q.exec(
    `INSERT INTO work_orders (org_id, party_id, title, status) VALUES ($1, $2, 'Seed completed job', 'complete')`,
    [orgId, partyId],
  );

  await q.exec(
    `INSERT INTO reviews (org_id, source, author_name, rating, response_status, party_id, reviewed_at)
     VALUES ($1, 'manual', 'Seed Reviewer', 4, 'none', $2, now())`,
    [orgId, partyId],
  );

  await q.exec(
    `INSERT INTO growth_opportunities (org_id, module, kind, title, status)
     VALUES ($1, 'grow', 'seo', 'Seed opportunity', 'open')`,
    [orgId],
  );

  const campaign = await q.one<{ id: string }>(
    `INSERT INTO grow_campaigns (org_id, name, status) VALUES ($1, 'Seed campaign', 'running') RETURNING id`,
    [orgId],
  );
  const contact = await q.one<{ id: string }>(
    `INSERT INTO grow_contacts (org_id, email, recipient_domain) VALUES ($1, $2, 'example.com') RETURNING id`,
    [orgId, `seed-${randomBytes(3).toString('hex')}@example.com`],
  );
  await q.exec(
    `INSERT INTO grow_enrollments (org_id, campaign_id, contact_id, state) VALUES ($1, $2, $3, 'active')`,
    [orgId, campaign!.id, contact!.id],
  );

  await q.exec(
    `INSERT INTO build_actions (org_id, kind, entity_type, entity_id, reason, channel, status, dedupe_key)
     VALUES ($1, 'deal_followup', 'deal', $2, 'seed', 'email', 'proposed', $3)`,
    [orgId, deal!.id, `seed:${deal!.id}`],
  );

  return { dealId: deal!.id, campaignId: campaign!.id };
}

async function main() {
  console.log('Background-job cross-tenant isolation regression test\n');

  const [orgA, orgB] = await withPlatform(async (q) => [await makeOrg(q, 'a'), await makeOrg(q, 'b')]);
  console.log(`Org A (empty): ${orgA}`);
  console.log(`Org B (seeded with every signal): ${orgB}\n`);

  try {
    const { campaignId: campaignB } = await withPlatform((q) => seedSignals(q, orgB));

    const run = <T>(fn: (q: Querier) => Promise<T>) =>
      withTenant({ orgId: orgA, userId: null, isStaff: false }, fn);

    console.log('-- buildDailyCycle (lib/buildActions.ts runDailyCycleForOrg) --');
    const cycle = await run((q) => runDailyCycleForOrg(q, orgA));
    check('org A gets zero proposals despite org B having every signal', cycle.proposed === 0,
      `proposed ${cycle.proposed}`);
    const leaked = await withPlatform((q) => q.rows(`SELECT id FROM build_actions WHERE org_id = $1`, [orgA]));
    check('org A has zero build_actions rows at all (it has no signals of its own)', leaked.length === 0,
      `${leaked.length} row(s)`);

    console.log('\n-- morning digest proposed-count query (lib/buildActions.ts sendMorningDigestIfNeeded) --');
    const { count } = (await run((q) =>
      q.one<{ count: number }>(`SELECT count(*)::int AS count FROM build_actions WHERE status = 'proposed'`)))
      ?? { count: -1 };
    check("org A's own proposed-action count is 0 even though org B has one", count === 0, `count ${count}`);

    console.log('\n-- growScheduler planning pass (lib/growScheduler.ts planOrgCampaigns) --');
    const plan = await run((q) => planOrgCampaigns(q, orgA));
    check("org A's campaign plan never mentions org B's campaign id", !plan.has(campaignB));
    check("org A's campaign plan is empty (A has no campaigns of its own)", plan.size === 0,
      `${plan.size} entrie(s)`);

    console.log("\n-- dashboard Next-Best-Action counts (routes/data.ts's own queries) --");
    const nba = await run((q) => q.one<{
      waiting_leads: number; completed_no_review_request: number; unreplied_reviews: number;
      stale_deals: number; open_opportunities: number;
    }>(
      `SELECT
         (SELECT count(*) FROM parties p WHERE p.is_lead AND p.deleted_at IS NULL AND p.reply_tag IS NULL
            AND EXISTS (SELECT 1 FROM timeline_events te WHERE te.party_id = p.id AND te.event_type = 'grow.reply'))::int
           AS waiting_leads,
         (SELECT count(*) FROM work_orders wo JOIN parties p ON p.id = wo.party_id
            WHERE wo.status = 'complete' AND p.last_review_request_at IS NULL)::int
           AS completed_no_review_request,
         (SELECT count(*) FROM reviews WHERE response_status = 'none')::int AS unreplied_reviews,
         (SELECT count(*) FROM deals WHERE status = 'open' AND updated_at < now() - interval '14 days')::int AS stale_deals,
         (SELECT count(*) FROM growth_opportunities WHERE status = 'open')::int AS open_opportunities`,
    ));
    check('waiting-leads count is 0', nba?.waiting_leads === 0, String(nba?.waiting_leads));
    check('completed-jobs-no-review-request count is 0', nba?.completed_no_review_request === 0, String(nba?.completed_no_review_request));
    check('unreplied-reviews count is 0', nba?.unreplied_reviews === 0, String(nba?.unreplied_reviews));
    check('stale-deals count is 0', nba?.stale_deals === 0, String(nba?.stale_deals));
    check('open-growth-opportunities count is 0', nba?.open_opportunities === 0, String(nba?.open_opportunities));
  } finally {
    await withPlatform((q) => q.exec(`DELETE FROM organizations WHERE id = ANY($1)`, [[orgA, orgB]]));
    await shutdown();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
