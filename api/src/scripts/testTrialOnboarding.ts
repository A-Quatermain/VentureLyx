/**
 * Venturelyx :: verification for "paste a URL" onboarding + the 7-day
 * trial (docs/specs/company-memory.md, docs/specs/trial-plan.md), same
 * convention as the other test*.ts scripts — a minimal Fastify app
 * (cookie + rateLimit + contextPlugin + authRoutes + onboardingRoutes +
 * companyMemoryRoutes + growRoutes), driven with app.inject() so real
 * route handlers run end to end wherever that's possible without a real
 * Stripe call.
 *
 * syncSubscriptionFromStripe (routes/billing.ts) itself always starts
 * with a live `stripe.subscriptions.retrieve()` — not callable here
 * without a real Stripe subscription. Its lock/unlock/ever_active_at/
 * AI-cap SQL is exercised directly instead, running the exact statements
 * against fixture rows and asserting the resulting state — this is the
 * same SQL the route runs, just without the Stripe round-trip in front
 * of it. Same treatment for growWorker.ts's GROW_NOT_TRIALING fragment
 * and sweepLockedOrgs.ts's candidate-selection query (deliberately
 * never calling deleteOrganization() here — that teardown path has its
 * own established behavior and nothing about it is new in this change).
 *
 * Covers:
 *   - GET /onboarding/status reflects real signals (intake key, seo
 *     site, leadsource settings) and POST /onboarding/dismiss persists
 *   - requireProvisioned's new 'locked' tier (organizations.status=
 *     'paused') blocks every requireProvisioned route unconditionally,
 *     regardless of the pre-payment gate toggle
 *   - requireGrowNotTrialing blocks Grow reads while
 *     billing_subscriptions.status='trialing', independent of
 *     modules.grow
 *   - growWorker.ts's GROW_NOT_TRIALING SQL fragment excludes a
 *     trialing org's running campaign from the worker's own org list
 *   - billing.ts's lock-on-first-failure / no-lock-on-renewal-failure /
 *     unlock-on-recovery / ever_active_at / trial AI-cap SQL
 *   - sweepLockedOrgs.ts's 30-day candidate-selection query
 */
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { withPlatform, shutdown, type Querier } from '../lib/db.js';
import { hashPassword } from '../lib/auth.js';
import contextPlugin from '../plugins/context.js';
import authRoutes from '../routes/auth.js';
import onboardingRoutes from '../routes/onboarding.js';
import companyMemoryRoutes from '../routes/companyMemory.js';
import growRoutes from '../routes/grow.js';

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

function cookieHeaderFrom(setCookie: string | string[] | undefined): string {
  const all = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const real = all.find((c) => c.includes('Max-Age')) ?? all[0];
  const pair = real?.split(';')[0];
  if (!pair) throw new Error('no Set-Cookie header on response');
  return pair;
}

async function buildApp() {
  const app = Fastify({ logger: false });
  await app.register(cookie, { secret: process.env.SESSION_SECRET! });
  await app.register(rateLimit, { max: 1000, timeWindow: '1 minute' });
  await app.register(contextPlugin);
  await app.register(authRoutes, { prefix: '/v1' });
  await app.register(onboardingRoutes, { prefix: '/v1' });
  await app.register(companyMemoryRoutes, { prefix: '/v1' });
  await app.register(growRoutes, { prefix: '/v1' });
  await app.ready();
  return app;
}

async function main() {
  const app = await buildApp();
  const orgIds: string[] = [];
  const userIds: string[] = [];

  try {
    const PASSWORD = 'correct-horse-battery-staple';
    const passwordHash = await hashPassword(PASSWORD);

    const { orgId, ownerId } = await withPlatform(async (q) => {
      const org = await q.one<{ id: string }>(
        `INSERT INTO organizations (slug, name, status, modules)
         VALUES ('test-trial-onb', 'Test Trial Onboarding Org', 'active', '{"grow":true}'::jsonb) RETURNING id`,
      );
      const owner = await q.one<{ id: string }>(
        `INSERT INTO users (email, password_hash, full_name, email_verified_at)
         VALUES ('owner@trial-onb-test.invalid', $1, 'Owner', now()) RETURNING id`,
        [passwordHash],
      );
      await q.exec(`INSERT INTO memberships (org_id, user_id, role, accepted_at) VALUES ($1,$2,'owner',now())`, [org!.id, owner!.id]);
      return { orgId: org!.id, ownerId: owner!.id };
    });
    orgIds.push(orgId);
    userIds.push(ownerId);

    async function login(): Promise<string> {
      const res = await app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: 'owner@trial-onb-test.invalid', password: PASSWORD } });
      if (res.statusCode !== 200) throw new Error(`login failed: ${res.statusCode} ${res.body}`);
      return cookieHeaderFrom(res.headers['set-cookie']);
    }
    const sessCookie = await login();

    console.log('-- onboarding/status + dismiss --');
    const statusBefore = await app.inject({ method: 'GET', url: '/v1/onboarding/status', headers: { cookie: sessCookie } });
    check('status 200', statusBefore.statusCode === 200, statusBefore.body);
    const before = statusBefore.json();
    check('not dismissed by default', before.dismissed === false);
    check('no memory yet', before.hasMemory === false);
    check('checklist starts all false', !before.checklist.websiteFormConnected && !before.checklist.scaleSeoSiteAdded && !before.checklist.leadSourceAreaPicked);

    await withPlatform((q) => q.exec(
      `INSERT INTO operate_intake_keys (org_id, key_hash, key_prefix, label, created_by) VALUES ($1,'x','vx_test','t',$2)`,
      [orgId, ownerId],
    ));
    await withPlatform((q) => q.exec(
      `INSERT INTO seo_sites (org_id, key, name, url, enabled, is_primary) VALUES ($1,'trial-onb-site','Test','https://example.invalid',true,true)`,
      [orgId],
    ));
    await withPlatform((q) => q.exec(
      `INSERT INTO leadsource_settings (org_id, counties, filing_types, file_date_window_days, include_dba, updated_by)
       VALUES ($1,'{BROWARD}','{DOMP}',7,false,$2)`,
      [orgId, ownerId],
    ));

    const statusAfter = (await app.inject({ method: 'GET', url: '/v1/onboarding/status', headers: { cookie: sessCookie } })).json();
    check('checklist picks up intake key', statusAfter.checklist.websiteFormConnected === true);
    check('checklist picks up seo site', statusAfter.checklist.scaleSeoSiteAdded === true);
    check('checklist picks up leadsource settings', statusAfter.checklist.leadSourceAreaPicked === true);

    const dismiss = await app.inject({ method: 'POST', url: '/v1/onboarding/dismiss', headers: { cookie: sessCookie } });
    check('dismiss 200', dismiss.statusCode === 200, dismiss.body);
    const statusAfterDismiss = (await app.inject({ method: 'GET', url: '/v1/onboarding/status', headers: { cookie: sessCookie } })).json();
    check('dismissed persists', statusAfterDismiss.dismissed === true);

    console.log('\n-- requireProvisioned: locked tier --');
    const memBeforeLock = await app.inject({ method: 'GET', url: '/v1/company-memory', headers: { cookie: sessCookie } });
    check('company-memory reachable before lock', memBeforeLock.statusCode === 200, memBeforeLock.body);

    await withPlatform((q) => q.exec(`UPDATE organizations SET status = 'paused', locked_at = now() WHERE id = $1`, [orgId]));
    const memAfterLock = await app.inject({ method: 'GET', url: '/v1/company-memory', headers: { cookie: sessCookie } });
    check('company-memory blocked while locked', memAfterLock.statusCode === 402, memAfterLock.body);
    check('locked error code', memAfterLock.json().code === 'trial_payment_failed', memAfterLock.body);

    await withPlatform((q) => q.exec(`UPDATE organizations SET status = 'active', locked_at = NULL WHERE id = $1`, [orgId]));
    const memAfterUnlock = await app.inject({ method: 'GET', url: '/v1/company-memory', headers: { cookie: sessCookie } });
    check('company-memory reachable again after unlock', memAfterUnlock.statusCode === 200, memAfterUnlock.body);

    console.log('\n-- requireGrowNotTrialing --');
    const growBeforeTrial = await app.inject({ method: 'GET', url: '/v1/grow/campaigns', headers: { cookie: sessCookie } });
    check('grow reachable with no subscription row', growBeforeTrial.statusCode === 200, growBeforeTrial.body);

    await withPlatform((q) => q.exec(
      `INSERT INTO billing_subscriptions (org_id, stripe_subscription_id, status, price_lookup_keys)
       VALUES ($1,'sub_test_trial','trialing','{platform_monthly}')`,
      [orgId],
    ));
    const growDuringTrial = await app.inject({ method: 'GET', url: '/v1/grow/campaigns', headers: { cookie: sessCookie } });
    check('grow blocked while trialing', growDuringTrial.statusCode === 402, growDuringTrial.body);
    check('trial grow error code', growDuringTrial.json().code === 'trial_grow_blocked', growDuringTrial.body);

    await withPlatform((q) => q.exec(`UPDATE billing_subscriptions SET status = 'active' WHERE org_id = $1`, [orgId]));
    const growAfterActive = await app.inject({ method: 'GET', url: '/v1/grow/campaigns', headers: { cookie: sessCookie } });
    check('grow reachable once active', growAfterActive.statusCode === 200, growAfterActive.body);

    console.log('\n-- growWorker.ts GROW_NOT_TRIALING fragment --');
    await withPlatform((q) => q.exec(`UPDATE billing_subscriptions SET status = 'trialing' WHERE org_id = $1`, [orgId]));
    const campaign = await withPlatform((q) => q.one<{ id: string }>(
      `INSERT INTO grow_campaigns (org_id, name, status) VALUES ($1,'Trial campaign','running') RETURNING id`, [orgId],
    ));
    const workerSelection = await withPlatform((q) => q.rows<{ org_id: string }>(
      `SELECT DISTINCT gc.org_id FROM grow_campaigns gc JOIN organizations o ON o.id = gc.org_id
        WHERE gc.status = 'running' AND (o.modules->>'grow')::boolean IS DISTINCT FROM false
          AND NOT EXISTS (SELECT 1 FROM billing_subscriptions bs WHERE bs.org_id = o.id AND bs.status = 'trialing')`,
    ));
    check('worker excludes a trialing org\'s running campaign', !workerSelection.some((r) => r.org_id === orgId));
    await withPlatform((q) => q.exec(`UPDATE billing_subscriptions SET status = 'active' WHERE org_id = $1`, [orgId]));
    const workerSelectionActive = await withPlatform((q) => q.rows<{ org_id: string }>(
      `SELECT DISTINCT gc.org_id FROM grow_campaigns gc JOIN organizations o ON o.id = gc.org_id
        WHERE gc.status = 'running' AND (o.modules->>'grow')::boolean IS DISTINCT FROM false
          AND NOT EXISTS (SELECT 1 FROM billing_subscriptions bs WHERE bs.org_id = o.id AND bs.status = 'trialing')`,
    ));
    check('worker includes the same org once active', workerSelectionActive.some((r) => r.org_id === orgId));
    await withPlatform((q) => q.exec(`DELETE FROM grow_campaigns WHERE id = $1`, [campaign!.id]));

    console.log('\n-- billing.ts lock/unlock/ever_active_at/AI-cap SQL --');
    await withPlatform((q) => q.exec(`DELETE FROM billing_subscriptions WHERE org_id = $1`, [orgId]));
    await withPlatform((q) => q.exec(`UPDATE organizations SET status = 'onboarding', locked_at = NULL, settings = '{}'::jsonb WHERE id = $1`, [orgId]));

    async function simulateSync(q: Querier, status: string) {
      const existing = await q.one<{ ever_active_at: string | null }>(`SELECT ever_active_at FROM billing_subscriptions WHERE org_id = $1`, [orgId]);
      const everActiveBefore = existing?.ever_active_at != null;
      await q.exec(
        `INSERT INTO billing_subscriptions (org_id, stripe_subscription_id, status, price_lookup_keys, ever_active_at)
         VALUES ($1,'sub_test_sim',$2,'{platform_monthly}',$3)
         ON CONFLICT (org_id) DO UPDATE SET status = EXCLUDED.status,
           ever_active_at = COALESCE(billing_subscriptions.ever_active_at, EXCLUDED.ever_active_at), updated_at = now()`,
        [orgId, status, status === 'active' ? new Date() : null],
      );
      if (status === 'trialing') {
        const current = await q.one<{ settings: Record<string, unknown> | null }>(`SELECT settings FROM organizations WHERE id = $1`, [orgId]);
        if (typeof current?.settings?.ai_spend_cap_monthly !== 'number') {
          await q.exec(`UPDATE organizations SET settings = $1 WHERE id = $2`, [JSON.stringify({ ...(current?.settings ?? {}), ai_spend_cap_monthly: 5 }), orgId]);
        }
      }
      if (!everActiveBefore && ['past_due', 'unpaid', 'canceled', 'incomplete_expired'].includes(status)) {
        await q.exec(`UPDATE organizations SET status = 'paused', locked_at = COALESCE(locked_at, now()) WHERE id = $1 AND status <> 'paused'`, [orgId]);
      } else if (status === 'active') {
        await q.exec(`UPDATE organizations SET status = 'onboarding', locked_at = NULL WHERE id = $1 AND status = 'paused'`, [orgId]);
      }
    }

    await withPlatform((q) => simulateSync(q, 'trialing'));
    const orgAfterTrialing = await withPlatform((q) => q.one<{ settings: { ai_spend_cap_monthly?: number } }>(`SELECT settings FROM organizations WHERE id = $1`, [orgId]));
    check('AI cap set to 5 on trial start', orgAfterTrialing?.settings?.ai_spend_cap_monthly === 5, JSON.stringify(orgAfterTrialing?.settings));

    await withPlatform((q) => simulateSync(q, 'past_due'));
    const orgAfterFirstFailure = await withPlatform((q) => q.one<{ status: string; locked_at: string | null }>(`SELECT status, locked_at FROM organizations WHERE id = $1`, [orgId]));
    check('first-ever charge failure locks the org', orgAfterFirstFailure?.status === 'paused' && orgAfterFirstFailure.locked_at != null, JSON.stringify(orgAfterFirstFailure));

    await withPlatform((q) => simulateSync(q, 'active'));
    const orgAfterRecovery = await withPlatform((q) => q.one<{ status: string; locked_at: string | null; ever_active_at: string | null }>(
      `SELECT o.status, o.locked_at, bs.ever_active_at FROM organizations o JOIN billing_subscriptions bs ON bs.org_id = o.id WHERE o.id = $1`, [orgId],
    ));
    check('recovery unlocks the org', orgAfterRecovery?.status === 'onboarding' && orgAfterRecovery.locked_at == null, JSON.stringify(orgAfterRecovery));
    check('ever_active_at now set', orgAfterRecovery?.ever_active_at != null);

    await withPlatform((q) => simulateSync(q, 'past_due'));
    const orgAfterRenewalFailure = await withPlatform((q) => q.one<{ status: string }>(`SELECT status FROM organizations WHERE id = $1`, [orgId]));
    check('renewal failure after ever-active does NOT lock', orgAfterRenewalFailure?.status !== 'paused', JSON.stringify(orgAfterRenewalFailure));

    console.log('\n-- sweepLockedOrgs.ts candidate-selection query --');
    await withPlatform((q) => q.exec(`UPDATE organizations SET status = 'paused', locked_at = now() - interval '31 days' WHERE id = $1`, [orgId]));
    const oldEnough = await withPlatform((q) => q.rows<{ id: string }>(
      `SELECT id FROM organizations WHERE status = 'paused' AND locked_at IS NOT NULL
         AND locked_at <= now() - ($1 || ' days')::interval AND deleted_at IS NULL`, [30],
    ));
    check('31-day-locked org is a sweep candidate', oldEnough.some((r) => r.id === orgId));

    await withPlatform((q) => q.exec(`UPDATE organizations SET locked_at = now() - interval '2 days' WHERE id = $1`, [orgId]));
    const tooRecent = await withPlatform((q) => q.rows<{ id: string }>(
      `SELECT id FROM organizations WHERE status = 'paused' AND locked_at IS NOT NULL
         AND locked_at <= now() - ($1 || ' days')::interval AND deleted_at IS NULL`, [30],
    ));
    check('2-day-locked org is NOT a sweep candidate yet', !tooRecent.some((r) => r.id === orgId));
  } finally {
    await withPlatform(async (q: Querier) => {
      for (const id of orgIds) await q.exec(`DELETE FROM organizations WHERE id = $1`, [id]);
      for (const id of userIds) await q.exec(`DELETE FROM users WHERE id = $1`, [id]);
    });
    await app.close();
    console.log(`\n${passed} passed, ${failed} failed`);
    if (failed > 0) process.exitCode = 1;
  }
}

main().catch((err) => { console.error(err); process.exitCode = 1; }).finally(() => shutdown());
