/**
 * Venturelyx :: company memory verification script, same convention as
 * the other test*.ts scripts. Covers:
 *   - cross-org RLS isolation on all three tables
 *   - the owner-edit upsert (merge semantics, version bump)
 *   - versioning (snapshot correctness, change_source attribution)
 *   - the onboarding direct-fill exception (works once, refused once a
 *     memory row already exists)
 *   - proposal create -> approve -> lands in company_memory as a new
 *     version; proposal create -> reject -> company_memory untouched
 *   - service area / competitors read live, never stored
 *   - resolveAIContext() actually returns a non-null companyMemory
 *     block once fields exist, and appendCompanyMemory() correctly
 *     splices it onto a system prompt — the same two calls every one
 *     of the ten AI routes makes, so this is the real wiring, not a
 *     mock of it.
 */
import { randomBytes } from 'node:crypto';
import { withPlatform, withTenant, shutdown, type Querier } from '../lib/db.js';
import {
  getCompanyMemory, saveOwnerEdit, directFillFromOnboarding, createProposal,
  listPendingProposals, resolveProposal, listVersions, getServiceAreaSummary,
  getCompetitorsSummary, renderCompanyMemoryBlock, appendCompanyMemory,
} from '../lib/companyMemory.js';
import { resolveAIContext } from '../lib/ai.js';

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

async function main() {
  console.log('Company memory verification\n');

  const suffix = randomBytes(4).toString('hex');
  const orgAId = await withPlatform((q) => createOrg(q, `test-cm-a-${suffix}`, 'Test Memory Org A'));
  const orgBId = await withPlatform((q) => createOrg(q, `test-cm-b-${suffix}`, 'Test Memory Org B'));
  // changed_by/resolved_by/updated_by are real FKs to users(id) — reuse any
  // existing user rather than a fabricated id the constraint would reject.
  const actorUserId = await withPlatform((q) => q.one<{ id: string }>(`SELECT id FROM users LIMIT 1`).then((r) => r!.id));

  try {
    console.log('-- onboarding direct-fill --');
    const filled = await withPlatform((q) =>
      directFillFromOnboarding(q, orgAId, { ideal_customers: 'Homeowners 30-55', voice_tone: 'Warm, plain-spoken' }, null));
    check('direct-fill creates version 1', filled.version === 1);
    check('direct-fill sets the given fields', filled.ideal_customers === 'Homeowners 30-55' && filled.voice_tone === 'Warm, plain-spoken');

    let refused = false;
    try {
      await withPlatform((q) => directFillFromOnboarding(q, orgAId, { notes: 'should not land' }, null));
    } catch {
      refused = true;
    }
    check('a second direct-fill on an org that already has memory is refused', refused);
    const unaffected = await withPlatform((q) => getCompanyMemory(q, orgAId));
    check('the refused second attempt did not touch the existing row', unaffected?.notes == null);

    console.log('\n-- owner edit: merge semantics + version bump --');
    const edited = await withPlatform((q) => saveOwnerEdit(q, orgAId, actorUserId, { pricing_notes: 'Premium, no discounts', notes: null }));
    check('owner edit bumps version to 2', edited.version === 2);
    check('owner edit sets the new field', edited.pricing_notes === 'Premium, no discounts');
    check('owner edit preserves an untouched field from direct-fill', edited.ideal_customers === 'Homeowners 30-55');
    check('owner edit can explicitly null out a field', edited.notes == null);

    console.log('\n-- versioning --');
    const versions = await withPlatform((q) => listVersions(q, orgAId));
    check('two versions recorded', versions.length === 2, `got ${versions.length}`);
    check('version 1 is change_source=onboarding_url', versions.find((v) => v.version === 1)?.change_source === 'onboarding_url');
    check('version 2 is change_source=owner', versions.find((v) => v.version === 2)?.change_source === 'owner');
    check('version 2 snapshot matches the current live row', versions.find((v) => v.version === 2)?.snapshot.pricing_notes === 'Premium, no discounts');

    console.log('\n-- proposal: approve lands as a new version --');
    const proposalId = await withPlatform((q) =>
      createProposal(q, orgAId, { differentiators: '24/7 emergency service' }, 'test_feature', 'Noticed this on the competitor crawl'));
    const pending = await withPlatform((q) => listPendingProposals(q, orgAId));
    check('proposal appears in the pending list', pending.some((p) => p.id === proposalId));

    const approved = await withPlatform((q) => resolveProposal(q, orgAId, proposalId, actorUserId, 'approved'));
    check('approving returns the updated memory row', approved?.differentiators === '24/7 emergency service');
    check('approving bumps the version again (to 3)', approved?.version === 3);
    const versionsAfterApprove = await withPlatform((q) => listVersions(q, orgAId));
    check('the new version is change_source=ai_proposed', versionsAfterApprove.find((v) => v.version === 3)?.change_source === 'ai_proposed');

    console.log('\n-- proposal: reject leaves company_memory untouched --');
    const proposal2Id = await withPlatform((q) =>
      createProposal(q, orgAId, { business_hours: 'Made up hours' }, 'test_feature', 'Low-confidence guess'));
    const beforeReject = await withPlatform((q) => getCompanyMemory(q, orgAId));
    const rejected = await withPlatform((q) => resolveProposal(q, orgAId, proposal2Id, actorUserId, 'rejected'));
    check('rejecting returns the memory row unchanged', rejected?.version === beforeReject?.version && rejected?.business_hours == null);
    const pendingAfterReject = await withPlatform((q) => listPendingProposals(q, orgAId));
    check('rejected proposal no longer appears in the pending list', !pendingAfterReject.some((p) => p.id === proposal2Id));

    const doubleResolve = await withPlatform((q) => resolveProposal(q, orgAId, proposal2Id, actorUserId, 'approved'));
    check('resolving an already-resolved proposal returns null', doubleResolve === null);

    console.log('\n-- cross-org RLS isolation --');
    const orgBView = await withTenant({ orgId: orgBId, userId: null, isStaff: false }, (q) => getCompanyMemory(q, orgAId));
    check('org B cannot read org A\'s memory by id', orgBView === null);
    const orgBUnscoped = await withTenant({ orgId: orgBId, userId: null, isStaff: false }, (q) => q.rows(`SELECT org_id FROM company_memory`));
    check('org B\'s unscoped SELECT sees zero rows (RLS, not app filtering)', orgBUnscoped.length === 0);
    const orgBVersions = await withTenant({ orgId: orgBId, userId: null, isStaff: false }, (q) => q.rows(`SELECT * FROM company_memory_versions WHERE org_id = $1`, [orgAId]));
    check('org B cannot read org A\'s versions even asking by org A\'s id directly', orgBVersions.length === 0);
    const orgBProposals = await withTenant({ orgId: orgBId, userId: null, isStaff: false }, (q) => q.rows(`SELECT * FROM company_memory_proposals WHERE org_id = $1`, [orgAId]));
    check('org B cannot read org A\'s proposals either', orgBProposals.length === 0);

    console.log('\n-- service area / competitors: read live, never stored --');
    await withPlatform((q) =>
      q.exec(`UPDATE organizations SET service_area_mode = 'radius', service_radius_miles = 25, city = 'Testville', region = 'FL' WHERE id = $1`, [orgAId]));
    const area = await withPlatform((q) => getServiceAreaSummary(q, orgAId));
    check('service area reads from organizations, not company_memory', area === '25-mile radius from Testville, FL', area ?? 'null');

    const site = await withPlatform((q) => q.one<{ id: string }>(`INSERT INTO seo_sites (org_id, key, name, url, is_primary) VALUES ($1, 'test', 'Test', 'https://example.com', true) RETURNING id`, [orgAId]));
    await withPlatform((q) => q.exec(`INSERT INTO seo_competitors (org_id, site_id, name, domain) VALUES ($1, $2, 'Rival Co', 'rival.com')`, [orgAId, site!.id]));
    const competitors = await withPlatform((q) => getCompetitorsSummary(q, orgAId));
    check('competitors read from seo_competitors, not company_memory', competitors === 'Rival Co (rival.com)', competitors ?? 'null');

    console.log('\n-- the actual AI wiring: resolveAIContext + appendCompanyMemory --');
    const ctx = await withTenant({ orgId: orgAId, userId: null, isStaff: false }, (q) => resolveAIContext(q, orgAId, 'page_generation'));
    check('resolveAIContext returns a non-null companyMemory block', !!ctx.companyMemory);
    check('the block includes a stored field', !!ctx.companyMemory?.includes('Premium, no discounts'));
    check('the block includes the live service area', !!ctx.companyMemory?.includes('Testville'));
    check('the block includes the live competitor', !!ctx.companyMemory?.includes('rival.com'));

    const spliced = appendCompanyMemory('You are a helpful assistant.', ctx.companyMemory);
    check('appendCompanyMemory splices it onto an existing system prompt', spliced.startsWith('You are a helpful assistant.') && spliced.includes('Testville'));
    const splicedWithNull = appendCompanyMemory('You are a helpful assistant.', null);
    check('appendCompanyMemory returns the prompt unchanged when there is nothing to add', splicedWithNull === 'You are a helpful assistant.');

    const emptyOrgBlock = await withPlatform((q) => renderCompanyMemoryBlock(q, orgBId));
    check('a brand-new org with nothing recorded gets a null block, not an empty one', emptyOrgBlock === null);
  } finally {
    await withPlatform(async (q) => {
      await q.exec(`DELETE FROM organizations WHERE id = $1`, [orgAId]);
      await q.exec(`DELETE FROM organizations WHERE id = $1`, [orgBId]);
    });
    await shutdown();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
