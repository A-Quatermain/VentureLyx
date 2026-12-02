/**
 * Venturelyx :: billable-module access verification script, same
 * convention as the other test*.ts scripts (see testLeadSourceDefaults.ts).
 * Covers the revenue-leak fix end to end:
 *   - a brand-new unpaid org is blocked from every billable module, reads
 *     and writes alike
 *   - a paying org (explicit true on every key) is unaffected
 *   - an admin grant (the same jsonb merge PATCH /admin/organizations/:id/
 *     modules does) turns a module on
 *   - a Stripe webhook event (syncEntitlements) grants exactly the
 *     modules its lookup keys map to, and nothing else
 *   - ai_team gates independently of its host module — a tier that has
 *     scaleseo but not ai_team (Growth Partner) can't reach the AI layer
 *   - the real orgs pinned by 048_pin_module_access.sql are unaffected by
 *     the default flip
 */
import { randomBytes } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { withPlatform, withTenant, shutdown, type Querier } from '../lib/db.js';
import { moduleGate, isModuleEnabled } from '../lib/moduleAccess.js';
import { syncEntitlements } from '../lib/billingEntitlements.js';
import { HttpError } from '../plugins/context.js';

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function createOrg(q: Querier, modules: Record<string, boolean>): Promise<string> {
  const org = await q.one<{ id: string }>(
    `INSERT INTO organizations (slug, name, status, modules)
     VALUES ($1, $2, 'active', $3::jsonb) RETURNING id`,
    [`test-${randomBytes(4).toString('hex')}`, 'Module Access Test Org', JSON.stringify(modules)],
  );
  return org!.id;
}

// moduleGate only reads req.ctx and req.db — a minimal fake request
// carrying the real withTenant path exercises the exact same code the
// Fastify preHandler runs in production.
function fakeReq(orgId: string): FastifyRequest {
  const ctx = { orgId, userId: null, isStaff: false };
  return {
    ctx,
    db: <T>(fn: (q: Querier) => Promise<T>) => withTenant(ctx, fn),
  } as unknown as FastifyRequest;
}

async function expectBlocked(orgId: string, moduleKey: string): Promise<boolean> {
  try {
    await moduleGate(moduleKey, false)(fakeReq(orgId), undefined as never);
    return false; // did not throw — not blocked
  } catch (err) {
    return err instanceof HttpError && err.statusCode === 403 && err.code === 'module_disabled';
  }
}

async function expectAllowed(orgId: string, moduleKey: string): Promise<boolean> {
  try {
    await moduleGate(moduleKey, false)(fakeReq(orgId), undefined as never);
    return true;
  } catch {
    return false;
  }
}

const BILLABLE = ['operate', 'scaleseo', 'grow', 'reviews', 'ai_team'];

// The 7 orgs 048_pin_module_access.sql pinned, so the real deploy doesn't
// regress — see the chat response this fix shipped with for the full
// audit trail behind each one.
const PINNED_ORG_IDS = [
  '7877a6af-4acf-4ac9-b7e5-8302eeddf617', // CampusPath
  'bef2778d-5dec-4264-ae08-f790be7b9fb5', // Atletico South Florida FC
  'e8ee6112-24ae-462a-b3de-a70cc288a259', // N&P Pools
  'eaaafc16-a0b4-4dc4-bf2b-e122ef216d1c', // GeoDyn Parking
  '969e909c-3aab-4d6c-b312-7716487cddc7', // Amber Cove
  'afbde5e9-b728-4335-99ce-03ad7f62038c', // AC of South Florida
  '69a5a8d0-8719-4911-9d38-e2eb29154b55', // IT Local Biz
];

async function main() {
  console.log('Module access verification\n');

  const freshOrgId = await withPlatform((q) => createOrg(q, {}));
  const payingOrgId = await withPlatform((q) =>
    createOrg(q, { operate: true, scaleseo: true, grow: true, reviews: true, ai_team: true }));
  // Growth Partner tier (lib/billingEntitlements.ts's LOOKUP_KEY_MODULES):
  // operate + scaleseo + reviews, but NOT ai_team or grow.
  const growthPartnerOrgId = await withPlatform((q) =>
    createOrg(q, { operate: true, scaleseo: true, reviews: true }));

  try {
    console.log('-- brand-new unpaid org: blocked from every billable module --');
    for (const key of BILLABLE) {
      check(`fresh org blocked from ${key}`, await expectBlocked(freshOrgId, key));
    }

    console.log('\n-- paying org (explicit true on every key): unaffected --');
    for (const key of BILLABLE) {
      check(`paying org allowed through ${key}`, await expectAllowed(payingOrgId, key));
    }

    console.log('\n-- ai_team gates independently of its host module --');
    check(
      'Growth Partner org (scaleseo true, ai_team absent) allowed through scaleseo itself',
      await expectAllowed(growthPartnerOrgId, 'scaleseo'),
    );
    check(
      'same org blocked from ai_team — the AI layer is sold and gated separately',
      await expectBlocked(growthPartnerOrgId, 'ai_team'),
    );
    check(
      'same org still blocked from grow (not on this tier at all)',
      await expectBlocked(growthPartnerOrgId, 'grow'),
    );

    console.log('\n-- admin grant (same jsonb merge as PATCH /admin/organizations/:id/modules) --');
    check('fresh org blocked from operate before the grant', await expectBlocked(freshOrgId, 'operate'));
    await withPlatform((q) =>
      q.exec(
        `UPDATE organizations SET modules = modules || '{"operate": true}'::jsonb WHERE id = $1`,
        [freshOrgId],
      ));
    check('fresh org allowed through operate after the admin grant', await expectAllowed(freshOrgId, 'operate'));
    check('fresh org still blocked from scaleseo — the grant only touched operate', await expectBlocked(freshOrgId, 'scaleseo'));

    console.log('\n-- webhook-granted access (syncEntitlements) --');
    const webhookOrgId = await withPlatform((q) => createOrg(q, {}));
    await withPlatform((q) => syncEntitlements(q, webhookOrgId, 'active', ['platform_monthly']));
    check('platform_monthly grants operate', await expectAllowed(webhookOrgId, 'operate'));
    check('platform_monthly does NOT grant scaleseo', await expectBlocked(webhookOrgId, 'scaleseo'));
    check('platform_monthly does NOT grant ai_team', await expectBlocked(webhookOrgId, 'ai_team'));

    await withPlatform((q) => syncEntitlements(q, webhookOrgId, 'canceled', ['platform_monthly']));
    check('a canceled subscription revokes operate again', await expectBlocked(webhookOrgId, 'operate'));
    await withPlatform((q) => q.exec(`DELETE FROM organizations WHERE id = $1`, [webhookOrgId]));

    console.log('\n-- isModuleEnabled() direct unit checks --');
    check('missing key, defaultEnabled=false -> disabled', isModuleEnabled({}, 'operate', false) === false);
    check('missing key, defaultEnabled=true -> enabled', isModuleEnabled({}, 'operate', true) === true);
    check('explicit false always wins over defaultEnabled=true', isModuleEnabled({ operate: false }, 'operate', true) === false);
    check('explicit true always wins over defaultEnabled=false', isModuleEnabled({ operate: true }, 'operate', false) === true);

    console.log('\n-- existing orgs unchanged after the default flip --');
    const pinned = await withPlatform((q) =>
      q.rows<{ id: string; name: string; modules: Record<string, boolean> }>(
        `SELECT id, name, modules FROM organizations WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`,
        [PINNED_ORG_IDS],
      ));
    check('all 7 pinned orgs found', pinned.length === PINNED_ORG_IDS.length, `found ${pinned.length}`);
    for (const org of pinned) {
      for (const key of BILLABLE) {
        check(`${org.name}: ${key} is explicit true`, org.modules?.[key] === true);
      }
    }
  } finally {
    await withPlatform(async (q) => {
      await q.exec(`DELETE FROM organizations WHERE id = $1`, [freshOrgId]);
      await q.exec(`DELETE FROM organizations WHERE id = $1`, [payingOrgId]);
      await q.exec(`DELETE FROM organizations WHERE id = $1`, [growthPartnerOrgId]);
    });
    await shutdown();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
