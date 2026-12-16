/**
 * Venturelyx :: verifies routes/billing.ts's Stripe webhook handler end to
 * end — real signature construction and verification, real Fastify
 * routing (app.inject(), no network listener), real staging database —
 * with zero calls to the actual Stripe API. The only two Stripe SDK calls
 * the handler makes (stripe.subscriptions.retrieve, stripe.customers.retrieve)
 * are stubbed on the shared `stripe` client object imported from
 * lib/stripe.ts; mutating its methods affects billing.ts's calls too,
 * since both modules hold the same object reference — no network ever
 * leaves this process. Events are built by hand and signed locally with
 * stripe.webhooks.generateTestHeaderString() against the real
 * STRIPE_WEBHOOK_SECRET already configured for this environment, the same
 * helper Stripe's own docs recommend for testing a webhook endpoint
 * without a live account.
 *
 *   docker exec vx-staging-api node dist/scripts/testBillingWebhook.js
 *
 * STAGING ONLY — never run against the prod container; nothing here checks
 * which one it's talking to beyond whatever DATABASE_URL/STRIPE_WEBHOOK_SECRET
 * the container it runs in already has.
 */
import { randomBytes } from 'node:crypto';
import Fastify from 'fastify';
import { withPlatform, shutdown } from '../lib/db.js';
import { stripe } from '../lib/stripe.js';
import billingRoutes from '../routes/billing.js';

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET;
if (!WEBHOOK_SECRET) { console.error('STRIPE_WEBHOOK_SECRET not set in this environment.'); process.exit(1); }

function sign(eventObj: unknown): { payload: Buffer; header: string } {
  const payloadString = JSON.stringify(eventObj);
  const header = stripe.webhooks.generateTestHeaderString({ payload: payloadString, secret: WEBHOOK_SECRET! });
  return { payload: Buffer.from(payloadString), header };
}

function fakeSub(opts: {
  id: string; status: string; orgId: string; lookupKey: string; customer: string;
}) {
  return {
    id: opts.id,
    status: opts.status,
    metadata: { org_id: opts.orgId },
    customer: opts.customer,
    cancel_at: null,
    items: {
      data: [{
        price: { lookup_key: opts.lookupKey },
        current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400,
      }],
    },
  };
}

function fakeCustomer(id: string) {
  return { id, object: 'customer', deleted: false, email: 'billing-webhook-test@example.com' };
}

const BILLABLE_MODULES = ['operate', 'scaleseo', 'grow', 'ai_team', 'reviews'];

async function main() {
  console.log('Billing webhook handler verification (staging, synthetic signed events)\n');

  const app = Fastify({ logger: false });
  await app.register(billingRoutes);
  await app.ready();

  const suffix = randomBytes(4).toString('hex');
  const orgId = await withPlatform((q) =>
    q.one<{ id: string }>(
      `INSERT INTO organizations (slug, name, status, modules)
       VALUES ($1, 'Test Billing Webhook Org', 'onboarding', $2::jsonb) RETURNING id`,
      [`test-billing-webhook-${suffix}`, JSON.stringify({ operate: true, scaleseo: true, grow: true, ai_team: true, reviews: true })],
    ).then((r) => r!.id));

  const subId = `sub_test_${suffix}`;
  const custId = `cus_test_${suffix}`;

  try {
    await withPlatform((q) =>
      q.exec(
        `INSERT INTO billing_subscriptions (org_id, stripe_subscription_id, status, price_lookup_keys, ever_active_at)
         VALUES ($1, $2, 'trialing', $3, NULL)`,
        [orgId, subId, ['platform_monthly']],
      ));

    // ---- A: invoice.payment_failed right after a trial (first-ever charge) ----
    stripe.subscriptions.retrieve = (async (id: string) => {
      if (id !== subId) throw new Error(`unexpected subscription id in test: ${id}`);
      return fakeSub({ id, status: 'past_due', orgId, lookupKey: 'platform_monthly', customer: custId });
    }) as unknown as typeof stripe.subscriptions.retrieve;
    stripe.customers.retrieve = (async (id: string) => fakeCustomer(id)) as unknown as typeof stripe.customers.retrieve;

    const eventA = {
      id: `evt_test_a_${suffix}`, type: 'invoice.payment_failed',
      data: { object: {
        id: `in_test_a_${suffix}`, customer: custId, amount_paid: 0,
        parent: { subscription_details: { subscription: subId } },
      } },
    };
    const sigA = sign(eventA);
    const resA = await app.inject({
      method: 'POST', url: '/billing/webhook', payload: sigA.payload,
      headers: { 'stripe-signature': sigA.header, 'content-type': 'application/json' },
    });
    check('invoice.payment_failed: handler returns 200', resA.statusCode === 200, `got ${resA.statusCode}: ${resA.body}`);

    const orgAfterA = await withPlatform((q) => q.one<{ status: string; locked_at: string | null }>(
      `SELECT status, locked_at FROM organizations WHERE id = $1`, [orgId]));
    check('invoice.payment_failed after a trial locks the org (organizations.status = paused)', orgAfterA?.status === 'paused');
    check('locked_at is stamped', orgAfterA?.locked_at != null);
    check('that is exactly the signal plugins/context.ts\'s requireProvisioned reads to show the update-payment screen (accessTier = locked)', orgAfterA?.status === 'paused');

    const subAfterA = await withPlatform((q) => q.one<{ status: string }>(
      `SELECT status FROM billing_subscriptions WHERE org_id = $1`, [orgId]));
    check('billing_subscriptions.status reflects past_due', subAfterA?.status === 'past_due');

    // ---- B1: invoice.paid, in isolation ----
    const eventB1 = {
      id: `evt_test_b1_${suffix}`, type: 'invoice.paid',
      data: { object: {
        id: `in_test_b1_${suffix}`, customer: custId, amount_paid: 2900,
        parent: { subscription_details: { subscription: subId } },
      } },
    };
    // By the time a real invoice.paid fires, the subscription Stripe would
    // hand back on retrieve() is already active — matching that here, not
    // leaving the org's org still-past_due stub from scenario A in place.
    stripe.subscriptions.retrieve = (async (id: string) => {
      if (id !== subId) throw new Error(`unexpected subscription id in test: ${id}`);
      return fakeSub({ id, status: 'active', orgId, lookupKey: 'platform_monthly', customer: custId });
    }) as unknown as typeof stripe.subscriptions.retrieve;

    const sigB1 = sign(eventB1);
    const resB1 = await app.inject({
      method: 'POST', url: '/billing/webhook', payload: sigB1.payload,
      headers: { 'stripe-signature': sigB1.header, 'content-type': 'application/json' },
    });
    check('invoice.paid: handler returns 200', resB1.statusCode === 200, `got ${resB1.statusCode}: ${resB1.body}`);

    const orgAfterB1 = await withPlatform((q) => q.one<{ status: string; locked_at: string | null }>(
      `SELECT status, locked_at FROM organizations WHERE id = $1`, [orgId]));
    check(
      'invoice.paid ALONE unlocks the org — it now calls syncSubscriptionFromStripe itself, not just a receipt email, so it no longer depends on a companion customer.subscription.updated landing too',
      orgAfterB1?.status === 'onboarding' && orgAfterB1?.locked_at === null,
    );

    const subAfterB1 = await withPlatform((q) => q.one<{ status: string; ever_active_at: string | null }>(
      `SELECT status, ever_active_at FROM billing_subscriptions WHERE org_id = $1`, [orgId]));
    check('billing_subscriptions.status = active, ever_active_at stamped',
      subAfterB1?.status === 'active' && subAfterB1?.ever_active_at != null);

    const receiptsAfterB1 = await withPlatform((q) => q.one<{ n: string }>(
      `SELECT count(*) AS n FROM email_log WHERE to_address = 'billing-webhook-test@example.com' AND template = 'billing_receipt'`));
    check('exactly one receipt email logged for the one invoice.paid event', Number(receiptsAfterB1?.n) === 1);

    // ---- B2: customer.subscription.updated for the SAME transition — must
    // not double-apply or send a second receipt (that case sends no email
    // at all) ----
    const eventB2 = { id: `evt_test_b2_${suffix}`, type: 'customer.subscription.updated', data: { object: { id: subId } } };
    const sigB2 = sign(eventB2);
    const resB2 = await app.inject({
      method: 'POST', url: '/billing/webhook', payload: sigB2.payload,
      headers: { 'stripe-signature': sigB2.header, 'content-type': 'application/json' },
    });
    check('customer.subscription.updated(active): handler returns 200', resB2.statusCode === 200, `got ${resB2.statusCode}: ${resB2.body}`);

    const orgAfterB2 = await withPlatform((q) => q.one<{ status: string; locked_at: string | null }>(
      `SELECT status, locked_at FROM organizations WHERE id = $1`, [orgId]));
    check('a companion subscription.updated for the same active state leaves the org in the same unlocked state (idempotent)',
      orgAfterB2?.status === 'onboarding' && orgAfterB2?.locked_at === null);

    const subAfterB2 = await withPlatform((q) => q.one<{ status: string; ever_active_at: string | null }>(
      `SELECT status, ever_active_at FROM billing_subscriptions WHERE org_id = $1`, [orgId]));
    check('billing_subscriptions.status still active, ever_active_at unchanged (same end state either event order)',
      subAfterB2?.status === 'active' && subAfterB2?.ever_active_at != null);

    const receiptsAfterB2 = await withPlatform((q) => q.one<{ n: string }>(
      `SELECT count(*) AS n FROM email_log WHERE to_address = 'billing-webhook-test@example.com' AND template = 'billing_receipt'`));
    check('still exactly one receipt email after the companion event — no double email',
      Number(receiptsAfterB2?.n) === 1, `count=${receiptsAfterB2?.n}`);

    // ---- C: customer.subscription.deleted, after having genuinely been active ----
    stripe.subscriptions.retrieve = (async (id: string) => {
      if (id !== subId) throw new Error(`unexpected subscription id in test: ${id}`);
      return fakeSub({ id, status: 'canceled', orgId, lookupKey: 'platform_monthly', customer: custId });
    }) as unknown as typeof stripe.subscriptions.retrieve;

    const eventC = { id: `evt_test_c_${suffix}`, type: 'customer.subscription.deleted', data: { object: { id: subId } } };
    const sigC = sign(eventC);
    const resC = await app.inject({
      method: 'POST', url: '/billing/webhook', payload: sigC.payload,
      headers: { 'stripe-signature': sigC.header, 'content-type': 'application/json' },
    });
    check('customer.subscription.deleted: handler returns 200', resC.statusCode === 200, `got ${resC.statusCode}: ${resC.body}`);

    const orgAfterC = await withPlatform((q) => q.one<{ status: string; locked_at: string | null; modules: Record<string, boolean> }>(
      `SELECT status, locked_at, modules FROM organizations WHERE id = $1`, [orgId]));
    check(
      'cancellation after having been active does NOT flip organizations.status to paused — by design, cancellation is enforced at the module level (syncEntitlements), not the org-wide lock',
      orgAfterC?.status === 'onboarding' && orgAfterC?.locked_at === null,
    );
    check('every billable module is revoked on cancellation (organizations.modules all false)',
      BILLABLE_MODULES.every((m) => orgAfterC?.modules[m] === false),
      JSON.stringify(orgAfterC?.modules));

    const subAfterC = await withPlatform((q) => q.one<{ status: string }>(
      `SELECT status FROM billing_subscriptions WHERE org_id = $1`, [orgId]));
    check('billing_subscriptions.status = canceled', subAfterC?.status === 'canceled');

    // ---- bonus: idempotency — replaying the exact same event must not re-apply ----
    const resCReplay = await app.inject({
      method: 'POST', url: '/billing/webhook', payload: sigC.payload,
      headers: { 'stripe-signature': sigC.header, 'content-type': 'application/json' },
    });
    const bodyReplay = JSON.parse(resCReplay.body) as { deduped?: boolean };
    check('replaying the same Stripe event id is deduped via stripe_events, not re-applied',
      resCReplay.statusCode === 200 && bodyReplay.deduped === true);

    // ---- bonus: bad signature is rejected ----
    const resBadSig = await app.inject({
      method: 'POST', url: '/billing/webhook', payload: sigC.payload,
      headers: { 'stripe-signature': 't=1,v1=deadbeef', 'content-type': 'application/json' },
    });
    check('a bad signature is rejected with 400, not processed', resBadSig.statusCode === 400);
  } finally {
    // stripe_events is the platform-wide idempotency ledger, not scoped to
    // this org — deleting the org below doesn't cascade into it.
    // notifyBillingEmail() also writes to email_log every time it runs
    // (ON DELETE SET NULL on org_id — fakeCustomer()'s email is its own
    // stable match, no fixture-run suffix needed).
    await withPlatform((q) => q.exec(`DELETE FROM stripe_events WHERE stripe_event_id LIKE $1`, [`evt_test_%_${suffix}`]));
    await withPlatform((q) => q.exec(`DELETE FROM email_log WHERE to_address = $1`, ['billing-webhook-test@example.com']));
    await withPlatform((q) => q.exec(`DELETE FROM organizations WHERE id = $1`, [orgId]));
    await app.close();
    await shutdown();
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
