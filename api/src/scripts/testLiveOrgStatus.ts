/**
 * Venturelyx :: customer-facing features work for real customers.
 *
 *   node dist/scripts/testLiveOrgStatus.js      (staging)
 *
 * Every signup lands on status 'onboarding' and stays there. Hosted lead
 * forms, public booking pages and trial nudges each required 'active', so
 * all three silently excluded every actual customer. Disposable org, no
 * owner (so no email can be sent), torn down in `finally`.
 */
import { randomBytes } from 'node:crypto';
import { withPlatform, withTenant, shutdown } from '../lib/db.js';
import { resolvePublicForm } from '../lib/leadForms.js';
import { listTrialingOrgs, sendTrialNudgeIfDue } from '../lib/trialNudge.js';

const BASE_URL = process.env.TEST_API_BASE ?? 'http://127.0.0.1:3000/v1';
let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

async function main() {
  const slug = `test-${randomBytes(4).toString('hex')}`;
  const orgId = await withPlatform(async (q) => {
    const org = await q.one<{ id: string }>(
      `INSERT INTO organizations (slug, name, status, modules)
       VALUES ($1, 'Live Status Test', 'onboarding', '{"operate": true}') RETURNING id`, [slug]);
    await q.exec(`INSERT INTO lead_forms (org_id, slug, name) VALUES ($1, 'f', 'F')`, [org!.id]);
    await q.exec(
      `INSERT INTO billing_subscriptions (org_id, stripe_subscription_id, status, price_lookup_keys, created_at)
       VALUES ($1, $2, 'trialing', '{}', now() - interval '25 hours')`, [org!.id, `sub_${slug}`]);
    return org!.id;
  });

  try {
    for (const [status, live] of [['onboarding', true], ['active', true], ['paused', false], ['prospect', false]] as const) {
      await withPlatform((q) => q.exec(`UPDATE organizations SET status = $2::app.org_status WHERE id = $1`, [orgId, status]));
      const want = live ? 'available' : 'refused';
      check(`${status}: lead form ${want}`, !!(await withPlatform((q) => resolvePublicForm(q, slug, 'f'))) === live);
      const booking = await fetch(`${BASE_URL}/public/book/${slug}`);
      check(`${status}: booking page ${want}`, booking.status === (live ? 200 : 404), `got ${booking.status}`);
      check(`${status}: trial nudges ${live ? 'included' : 'skipped'}`,
        (await withPlatform(listTrialingOrgs)).some((o) => o.id === orgId) === live);
    }

    await withPlatform((q) => q.exec(
      `UPDATE organizations SET status = 'onboarding', settings = '{"keep": 1}' WHERE id = $1`, [orgId]));
    const nudge = async () => {
      const org = (await withPlatform(listTrialingOrgs)).find((o) => o.id === orgId)!;
      // Stale on purpose: a setting saved after the list was read must survive.
      return withTenant({ orgId, userId: null, isStaff: false }, (q) => sendTrialNudgeIfDue(q, { ...org, settings: { trial_nudges_sent: org.settings?.trial_nudges_sent } }));
    };
    check('day 1 is due 25 hours in', (await nudge()) === 1);
    check('a second run the same day does nothing', (await nudge()) === null);
    const after = await withPlatform((q) => q.one<{ settings: Record<string, unknown> }>(
      `SELECT settings FROM organizations WHERE id = $1`, [orgId]));
    check('other settings are left alone', after!.settings.keep === 1, JSON.stringify(after!.settings));
  } finally {
    await withPlatform((q) => q.exec(`DELETE FROM organizations WHERE id = $1`, [orgId]));
    await shutdown();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
