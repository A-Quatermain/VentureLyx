/**
 * Venturelyx :: Stripe billing routes.
 *
 * checkout/portal create sessions only — neither one writes subscription
 * state. The webhook is the only writer (lib/billingEntitlements.ts's own
 * header explains why), which is also why checkout doesn't optimistically
 * unlock anything on return: the real unlock happens moments later when
 * Stripe's checkout.session.completed event lands here.
 *
 * The webhook route is registered in its own nested plugin scope
 * specifically so addContentTypeParser('application/json', ...) overriding
 * to a raw Buffer applies ONLY to that one route — Fastify's content-type
 * parsers are scoped to the plugin encapsulation they're registered in, so
 * checkout/portal above keep normal JSON parsing. constructEvent() needs
 * the exact raw bytes Stripe signed; re-serializing an already-parsed JSON
 * object would produce different bytes and fail signature verification
 * even for a 100% legitimate event.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import Stripe from 'stripe';
import { stripe, resolvePrice, resolvePrices, getOrCreateStripeCustomer } from '../lib/stripe.js';
import { syncEntitlements } from '../lib/billingEntitlements.js';
import { HttpError } from '../plugins/context.js';
import { withPlatform, withTenant, type Querier } from '../lib/db.js';
import { newSessionToken, hashToken } from '../lib/auth.js';
import { sendEmail } from '../lib/email.js';
import { billingReceiptEmail, billingPaymentFailedEmail, onboardingWelcomeEmail } from '../lib/emailTemplates.js';
import { sendOrgMetaEvent } from '../lib/metaCapi.js';
import { randomUUID } from 'node:crypto';

const APP_BASE_URL = process.env.APP_BASE_URL ?? 'https://app.venturelyx.com';
// The public marketing site — only used for the new-signup checkout's
// success_url (below), a public "thank you" page that fires the browser
// Meta Pixel's StartTrial before handing off into the app. Every other
// checkout (an existing org adding a module/plan) still lands on
// APP_BASE_URL directly, unchanged.
const MARKETING_BASE_URL = process.env.MARKETING_BASE_URL ?? 'https://venturelyx.com';
const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

// docs/specs/trial-plan.md's "propose a number" — conservative enough
// that a trial can't run up a real bill before day 8, generous enough to
// actually try the AI features the tier being trialed includes. Raising
// it is the same Settings -> AI control every paying org already has.
const TRIAL_AI_SPEND_CAP = 5;

/** Re-fetches the subscription fresh from Stripe (expanded, so every item's
 *  price.lookup_key is present) rather than trusting the webhook payload's
 *  own snapshot — correctness over saving one API call, and this is called
 *  at most a few times per billing event, never per-request. Resolves the
 *  owning org from the subscription's own metadata.org_id first (set at
 *  checkout), falling back to the customer-id join — either is normally
 *  sufficient; keeping both means one missing field can't orphan an event. */
async function syncSubscriptionFromStripe(stripeSubscriptionId: string): Promise<void> {
  const sub = await stripe.subscriptions.retrieve(stripeSubscriptionId, {
    expand: ['items.data.price'],
  });

  const orgId = sub.metadata.org_id || await withPlatform((q) =>
    q.one<{ org_id: string }>(
      `SELECT org_id FROM billing_customers WHERE stripe_customer_id = $1`,
      [typeof sub.customer === 'string' ? sub.customer : sub.customer.id],
    ),
  ).then((r) => r?.org_id);

  if (!orgId) {
    console.error({ subscriptionId: stripeSubscriptionId }, 'billing webhook: could not resolve org for subscription');
    return;
  }

  const lookupKeys = sub.items.data
    .map((item) => (item.price as Stripe.Price).lookup_key)
    .filter((k): k is string => !!k);

  // Stripe's Subscription type carries current_period_end on each item in
  // newer API versions, not the top-level object — current_period_end here
  // is the latest (and in practice only, for every catalog price above,
  // since nothing mixes billing intervals within one subscription) item's.
  const periodEnd = sub.items.data[0]?.current_period_end;
  const cancelAt = sub.cancel_at;

  await withTenant({ orgId, userId: null, isStaff: false }, async (q) => {
    // Read before the upsert below overwrites it — this is the one
    // signal that tells a first-ever post-trial charge failure (lock
    // immediately) apart from a renewal failure on a subscription that
    // has billed successfully before (today's past_due grace period,
    // unchanged). Both report the identical Stripe status.
    const existing = await q.one<{ ever_active_at: string | null }>(
      `SELECT ever_active_at FROM billing_subscriptions WHERE org_id = $1`, [orgId],
    );
    const everActiveBefore = existing?.ever_active_at != null;

    await q.exec(
      `INSERT INTO billing_subscriptions
         (org_id, stripe_subscription_id, status, price_lookup_keys, current_period_end, cancel_at, ever_active_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (org_id) DO UPDATE SET
         stripe_subscription_id = EXCLUDED.stripe_subscription_id,
         status = EXCLUDED.status,
         price_lookup_keys = EXCLUDED.price_lookup_keys,
         current_period_end = EXCLUDED.current_period_end,
         cancel_at = EXCLUDED.cancel_at,
         ever_active_at = COALESCE(billing_subscriptions.ever_active_at, EXCLUDED.ever_active_at),
         updated_at = now()`,
      [
        orgId, sub.id, sub.status, lookupKeys,
        periodEnd ? new Date(periodEnd * 1000) : null,
        cancelAt ? new Date(cancelAt * 1000) : null,
        sub.status === 'active' ? new Date() : null,
      ],
    );
    await syncEntitlements(q, orgId, sub.status, lookupKeys);

    // Conservative AI allowance for the trial window
    // (docs/specs/trial-plan.md) — one write the moment a trial starts,
    // reusing organizations.settings.ai_spend_cap_monthly's existing
    // spend-cap enforcement (lib/ai.ts) rather than any new check. Only
    // fills it in if nothing's set yet — never stomps a cap an admin
    // already chose (irrelevant in practice for a brand-new org's very
    // first subscription, but still the correct guard).
    if (sub.status === 'trialing') {
      const current = await q.one<{ settings: Record<string, unknown> | null }>(
        `SELECT settings FROM organizations WHERE id = $1`, [orgId],
      );
      if (typeof current?.settings?.ai_spend_cap_monthly !== 'number') {
        const merged = { ...(current?.settings ?? {}), ai_spend_cap_monthly: TRIAL_AI_SPEND_CAP };
        await q.exec(`UPDATE organizations SET settings = $1 WHERE id = $2`, [JSON.stringify(merged), orgId]);
      }
    }

    // First-ever charge failing right out of trial: lock immediately,
    // no grace period — a deliberate departure from the past_due
    // philosophy that otherwise applies to every renewal. A later
    // successful charge (card fixed, Stripe recovered) unlocks.
    if (!everActiveBefore && (sub.status === 'past_due' || sub.status === 'unpaid' || sub.status === 'canceled' || sub.status === 'incomplete_expired')) {
      await q.exec(
        `UPDATE organizations SET status = 'paused', locked_at = COALESCE(locked_at, now()), updated_at = now()
          WHERE id = $1 AND status <> 'paused'`,
        [orgId],
      );
    } else if (sub.status === 'active') {
      await q.exec(
        `UPDATE organizations SET status = 'onboarding', locked_at = NULL, updated_at = now()
          WHERE id = $1 AND status = 'paused'`,
        [orgId],
      );
    }

    // Conversion: the one place a prospect org ever becomes a real
    // customer. Guarded on org.status itself (not on event type) so this
    // is idempotent across every subscription.updated retry/replay — it
    // only ever fires once, the moment status is still 'prospect'.
    if (sub.status === 'active' || sub.status === 'trialing') {
      await convertProspectIfNeeded(q, orgId, sub);
    }
  });
}

/**
 * Flips organizations.status prospect -> onboarding on first confirmed
 * payment — the payment gate (plugins/context.ts's requireProvisioned)
 * keys off exactly this column, for both paths that can reach here:
 *
 *   - Admin-generated checkout (routes/growthScans.ts): sub.metadata.deal_id
 *     is set. Advances the deal, marks its checkout session completed, and
 *     invites the primary contact as owner via the EXISTING org_invites /
 *     invite-accept flow (routes/auth.ts) — this is the only account/
 *     membership ever created for one of these orgs, and it reuses the
 *     same organization id throughout. Zero duplicate organizations.
 *   - Self-service signup (routes/growthScans.ts's self-service endpoint):
 *     no deal_id — the real user+membership already exist from signup,
 *     so there's nothing left to provision beyond the status flip itself.
 */
async function convertProspectIfNeeded(q: Querier, orgId: string, sub: Stripe.Subscription): Promise<void> {
  const org = await q.one<{ status: string; name: string }>(`SELECT status, name FROM organizations WHERE id = $1`, [orgId]);
  if (!org || org.status !== 'prospect') return;

  await q.exec(`UPDATE organizations SET status = 'onboarding', updated_at = now() WHERE id = $1`, [orgId]);

  const dealId = sub.metadata.deal_id;
  if (!dealId) return;

  await q.exec(`UPDATE deals SET stage = 'paid', updated_at = now() WHERE id = $1`, [dealId]);
  await q.exec(
    `UPDATE deal_checkout_sessions SET status = 'completed', completed_at = now(), stripe_subscription_id = $2
      WHERE deal_id = $1 AND status = 'open'`,
    [dealId, sub.id],
  );

  const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;
  const customer = await stripe.customers.retrieve(customerId);
  const email = customer && !customer.deleted ? customer.email : null;

  if (email) {
    const inviteToken = newSessionToken();
    await q.exec(
      `INSERT INTO org_invites (org_id, email, role, token_hash, expires_at)
       VALUES ($1,$2,'owner',$3, now() + interval '14 days')
       ON CONFLICT (org_id, email) WHERE accepted_at IS NULL
       DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at, created_at = now()`,
      [orgId, email, hashToken(inviteToken)],
    );
    const { subject, html, text } = onboardingWelcomeEmail(org.name, `${APP_BASE_URL}/invite/accept?token=${inviteToken}`);
    await sendEmail(q, { to: email, subject, html, text, template: 'onboarding_welcome', orgId });
  }

  if (sub.metadata.plan_key === 'founding') {
    await scheduleFoundingReversion(sub).catch((err) => {
      // The subscription itself is already correct either way — a
      // schedule failure here must not fail the webhook (Stripe would
      // retry an already-fully-applied payment event forever). Worst
      // case: a founding subscription keeps billing at the founding rate
      // past 12 months until someone notices and fixes it by hand.
      console.error({ err, subscriptionId: sub.id }, 'failed to create Founding Business reversion schedule');
    });
  }
}

/** Converts the flat Founding Business subscription into a two-phase
 *  Subscription Schedule: 12 billing cycles at the founding rate, then an
 *  open-ended phase on the SAME launch_growth_monthly price object Launch
 *  & Growth itself uses — a structural revert, not a duplicate price. */
async function scheduleFoundingReversion(sub: Stripe.Subscription): Promise<void> {
  const reversionPrice = await resolvePrice('launch_growth_monthly');
  const schedule = await stripe.subscriptionSchedules.create({ from_subscription: sub.id });
  // Replacing the whole phases array requires the first phase's start_date
  // explicitly — Stripe does not infer it from the schedule it was just
  // derived from (verified against a real 400: "missing at least one
  // phase with a `start_date` to anchor end dates to").
  await stripe.subscriptionSchedules.update(schedule.id, {
    phases: [
      { items: schedule.phases[0]!.items as never, start_date: schedule.phases[0]!.start_date, duration: { interval: 'month', interval_count: 12 } },
      { items: [{ price: reversionPrice.id, quantity: 1 }] },
    ],
  });
}

/** Resolves the org and a real contact email straight from Stripe's own
 *  invoice/customer objects — never guesses which Venturelyx user to
 *  notify, since the Stripe customer's email is exactly the address that
 *  actually completed checkout. orgId comes from the subscription's
 *  metadata (set at checkout) exactly like syncSubscriptionFromStripe. */
async function notifyBillingEmail(invoice: Stripe.Invoice, kind: 'paid' | 'payment_failed'): Promise<void> {
  const subField = invoice.parent?.subscription_details?.subscription;
  const subId = typeof subField === 'string' ? subField : subField?.id;
  if (!subId) return;

  const sub = await stripe.subscriptions.retrieve(subId);
  const orgId = sub.metadata.org_id;
  if (!orgId) return;

  const customerId = typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
  const customer = customerId ? await stripe.customers.retrieve(customerId) : null;
  const email = customer && !customer.deleted ? customer.email : null;
  if (!email) return;

  await withTenant({ orgId, userId: null, isStaff: false }, async (q) => {
    const org = await q.one<{ name: string }>(`SELECT name FROM organizations WHERE id = $1`, [orgId]);
    if (!org) return;

    if (kind === 'paid') {
      const { subject, html, text } = billingReceiptEmail(
        org.name, `$${(invoice.amount_paid / 100).toFixed(2)}`, sub.items.data[0]?.price.lookup_key ?? 'Venturelyx',
      );
      await sendEmail(q, { to: email, subject, html, text, template: 'billing_receipt', orgId });
    } else {
      const { subject, html, text } = billingPaymentFailedEmail(org.name, `${process.env.APP_BASE_URL ?? 'https://app.venturelyx.com'}/settings`);
      await sendEmail(q, { to: email, subject, html, text, template: 'billing_payment_failed', orgId });
    }
  });
}

// Part 3 (Venturelyx's own funnel): Purchase, server-side, on the first
// paid invoice of a self-service growth-scan signup's subscription —
// against the internal venturelyx org's Meta integration, value from
// Stripe, never the new org's own (same reasoning as CompleteRegistration/
// StartTrial above: a brand-new org can't have one configured yet).
// "First" is asked of Stripe directly (only one paid invoice exists yet
// for this subscription) rather than tracked locally — simpler and can't
// drift from what Stripe itself considers paid.
async function sendFirstPurchaseToVenturelyx(subId: string, invoice: Stripe.Invoice): Promise<void> {
  if (invoice.amount_paid <= 0) return;
  try {
    const sub = await stripe.subscriptions.retrieve(subId);
    if (!sub.metadata?.deal_id) return;

    const paidInvoices = await stripe.invoices.list({ subscription: subId, status: 'paid', limit: 2 });
    if (paidInvoices.data.length !== 1) return; // not the first

    const customerId = typeof invoice.customer === 'string' ? invoice.customer : invoice.customer?.id;
    const customer = customerId ? await stripe.customers.retrieve(customerId) : null;
    const email = customer && !customer.deleted ? customer.email : null;

    await withPlatform(async (q) => {
      const venturelyx = await q.one<{ id: string }>(`SELECT id FROM organizations WHERE slug = 'venturelyx'`);
      if (!venturelyx) return;
      await sendOrgMetaEvent(q, venturelyx.id, {
        eventName: 'Purchase', eventId: randomUUID(), email,
        value: invoice.amount_paid / 100, currency: invoice.currency?.toUpperCase() ?? 'USD',
      });
    });
  } catch {
    // Best-effort, same posture as every other Meta send in this app —
    // never let a tracking failure touch the invoice/webhook response.
  }
}

const checkoutInput = z.object({
  lookupKeys: z.array(z.string().min(1)).min(1),
  // Dedup token for the browser Meta Pixel's StartTrial on the public
  // thank-you page this redirects to on a new signup (see success_url
  // below) — carried through Stripe via subscription metadata since the
  // browser is gone for the whole Checkout round-trip.
  eventId: z.string().trim().max(200).optional(),
});

export default async function billingRoutes(app: FastifyInstance) {
  app.get('/billing/status', async (req) => {
    req.requireRole('viewer');
    const orgId = req.ctx.orgId!;

    return req.db(async (q) => {
      const [subscription, org] = await Promise.all([
        q.one(
          `SELECT status, price_lookup_keys, current_period_end, cancel_at
             FROM billing_subscriptions WHERE org_id = $1`,
          [orgId],
        ),
        q.one<{ status: string; locked_at: string | null }>(
          `SELECT status, locked_at FROM organizations WHERE id = $1`, [orgId],
        ),
      ]);
      // trialDaysLeft reuses current_period_end — during a trial that IS
      // the trial's end moment (the first billing period is the trial
      // itself), so no separate trial_end column was needed.
      const trialDaysLeft = subscription?.status === 'trialing' && subscription.current_period_end
        ? Math.max(0, Math.ceil((new Date(subscription.current_period_end).getTime() - Date.now()) / 86_400_000))
        : null;
      return {
        subscription,
        trialDaysLeft,
        locked: org?.status === 'paused',
        lockedAt: org?.locked_at ?? null,
      };
    });
  });

  app.post('/billing/checkout', async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const orgId = req.ctx.orgId!;
    const { lookupKeys, eventId } = checkoutInput.parse(req.body);

    const prices = await resolvePrices(lookupKeys);

    return req.db(async (q) => {
      const org = await q.one<{ name: string }>(`SELECT name FROM organizations WHERE id = $1`, [orgId]);
      if (!org) throw new HttpError(404, 'Organization not found', 'not_found');

      const customerId = await getOrCreateStripeCustomer(q, orgId, org.name, sess.email);

      // If this org has a Growth Scan Funnel deal (the self-service $129
      // signup — routes/growthScans.ts — creates one at intake_started),
      // carry its id so convertProspectIfNeeded can advance it on
      // checkout.session.completed exactly like an admin-generated
      // checkout does. Absent for a pre-existing paying customer adding a
      // module or a second business — nothing to advance there.
      const deal = await q.one<{ id: string }>(
        `SELECT d.id FROM deals d JOIN pipelines p ON p.id = d.pipeline_id
          WHERE d.org_id = $1 AND p.name = 'Growth Scan Funnel'
          ORDER BY d.created_at DESC LIMIT 1`,
        [orgId],
      );

      // 7-day trial, card required (Stripe Checkout's default for
      // mode:'subscription' — collected unless payment_method_collection
      // is explicitly set to 'if_required', which this isn't). Only
      // platform_monthly — the one tier actually sold through this
      // self-serve checkout; Growth Partner/Launch & Growth/Founding are
      // sales-assisted (see BillingCard's own copy on the Settings page)
      // and were never meant to get a trial here.
      const trialDays = lookupKeys.includes('platform_monthly') ? 7 : undefined;

      const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        customer: customerId,
        line_items: prices.map((p) => ({ price: p.id, quantity: 1 })),
        allow_promotion_codes: true,
        subscription_data: {
          ...(trialDays ? { trial_period_days: trialDays } : {}),
          metadata: {
            org_id: orgId,
            ...(deal ? { deal_id: deal.id, plan_key: lookupKeys[0]!.replace(/_monthly$/, '') } : {}),
            ...(eventId ? { meta_event_id: eventId } : {}),
          },
        },
        // `deal` only exists for the self-service growth-scan signup (see
        // the comment above it) — that's the one checkout that should
        // hand off through a public page first, to fire the browser Meta
        // Pixel's StartTrial before landing in the app. Every other
        // checkout (existing org, adding a module/plan) goes straight to
        // Settings exactly as before.
        success_url: deal
          ? `${MARKETING_BASE_URL}/get-started/thank-you?event_id=${encodeURIComponent(eventId ?? '')}`
          : `${APP_BASE_URL}/settings?billing=success`,
        cancel_url: `${APP_BASE_URL}/settings?billing=cancelled`,
      });

      return { url: session.url };
    });
  });

  app.post('/billing/portal', async (req) => {
    req.requireRole('admin');
    const orgId = req.ctx.orgId!;

    return req.db(async (q) => {
      const existing = await q.one<{ stripe_customer_id: string }>(
        `SELECT stripe_customer_id FROM billing_customers WHERE org_id = $1`, [orgId],
      );
      if (!existing) {
        throw new HttpError(400, 'This business has no billing account yet — subscribe first.', 'no_customer');
      }

      const session = await stripe.billingPortal.sessions.create({
        customer: existing.stripe_customer_id,
        return_url: `${APP_BASE_URL}/settings`,
      });
      return { url: session.url };
    });
  });

  // Nested scope: addContentTypeParser here does not leak to the two
  // routes above, or to any other route file — see this file's own header.
  await app.register(async (webhookScope) => {
    webhookScope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => {
      done(null, body);
    });

    webhookScope.post('/billing/webhook', async (req, reply) => {
      if (!webhookSecret) {
        req.log.error('STRIPE_WEBHOOK_SECRET is not set — refusing to process webhook');
        return reply.status(500).send();
      }
      const signature = req.headers['stripe-signature'];
      if (!signature || typeof signature !== 'string') {
        return reply.status(400).send('Missing stripe-signature header');
      }

      let event: Stripe.Event;
      try {
        event = stripe.webhooks.constructEvent(req.body as Buffer, signature, webhookSecret);
      } catch (err) {
        req.log.warn({ err }, 'Stripe webhook signature verification failed');
        return reply.status(400).send('Invalid signature');
      }

      // Idempotency: a Stripe retry, or a replayed event from `stripe
      // listen` during testing, must not re-apply an entitlement change.
      // withPlatform, not withTenant — this event has no org context of
      // its own yet, and stripe_events itself is a platform-only ledger
      // (migration 021).
      const isNew = await withPlatform((q) =>
        q.exec(
          `INSERT INTO stripe_events (stripe_event_id, event_type) VALUES ($1, $2)
           ON CONFLICT (stripe_event_id) DO NOTHING`,
          [event.id, event.type],
        ),
      );
      if (isNew === 0) {
        return reply.status(200).send({ received: true, deduped: true });
      }

      try {
        switch (event.type) {
          case 'checkout.session.completed': {
            const session = event.data.object as Stripe.Checkout.Session;
            if (typeof session.subscription === 'string') {
              await syncSubscriptionFromStripe(session.subscription);

              // Part 3 (Venturelyx's own funnel): StartTrial, server-side,
              // against the internal venturelyx org's own Meta integration
              // — never the new org's (it can't have one configured yet).
              // Only for the self-service growth-scan signup, identified
              // the same way convertProspectIfNeeded() is: deal_id in this
              // subscription's own metadata, set only by that one checkout
              // path (routes/billing.ts's POST /billing/checkout).
              try {
                const sub = await stripe.subscriptions.retrieve(session.subscription);
                if (sub.metadata?.deal_id) {
                  await withPlatform(async (q) => {
                    const venturelyx = await q.one<{ id: string }>(`SELECT id FROM organizations WHERE slug = 'venturelyx'`);
                    if (venturelyx) {
                      await sendOrgMetaEvent(q, venturelyx.id, {
                        eventName: 'StartTrial',
                        eventId: sub.metadata.meta_event_id || randomUUID(),
                        email: session.customer_details?.email ?? undefined,
                      });
                    }
                  });
                }
              } catch (err) {
                req.log.error({ err }, 'meta capi StartTrial send failed');
              }
            }
            break;
          }
          case 'customer.subscription.created':
          case 'customer.subscription.updated':
          case 'customer.subscription.deleted': {
            // .created only ever fires for a subscription made directly via
            // the Stripe API, never through Checkout — checkout.session.completed
            // above already syncs those. Both land here safely: syncSubscriptionFromStripe
            // re-fetches and re-derives from the subscription's own current
            // state every time, so a .created immediately followed by the
            // same subscription's own .updated (or a replayed webhook) is
            // idempotent, not a double-apply.
            const subscription = event.data.object as Stripe.Subscription;
            await syncSubscriptionFromStripe(subscription.id);
            break;
          }
          case 'invoice.payment_failed': {
            // Invoice.subscription was removed in favor of this nested path
            // in this API version — verified against the installed stripe
            // package's own types, not assumed.
            const invoice = event.data.object as Stripe.Invoice;
            const subField = invoice.parent?.subscription_details?.subscription;
            const subId = typeof subField === 'string' ? subField : subField?.id;
            if (subId) await syncSubscriptionFromStripe(subId);
            await notifyBillingEmail(invoice, 'payment_failed');
            break;
          }
          case 'invoice.paid': {
            // Mirrors invoice.payment_failed above: a paid invoice unlocks
            // the org on its own now, rather than relying on a companion
            // customer.subscription.updated landing too — found via
            // testBillingWebhook.ts, which showed invoice.paid alone did
            // nothing but send a receipt. Stripe normally fires both for a
            // successful retry, but nothing guarantees that ordering or
            // delivery. syncSubscriptionFromStripe() re-derives from the
            // subscription's own current state on every call, so this is
            // idempotent no matter how many of these land for the same
            // transition, and it sends no email of its own — the receipt
            // below still fires exactly once per invoice.paid event
            // (stripe_events dedup, above, already covers a true replay).
            const invoice = event.data.object as Stripe.Invoice;
            const subField = invoice.parent?.subscription_details?.subscription;
            const subId = typeof subField === 'string' ? subField : subField?.id;
            if (subId) await syncSubscriptionFromStripe(subId);
            await notifyBillingEmail(invoice, 'paid');
            if (subId) await sendFirstPurchaseToVenturelyx(subId, invoice);
            break;
          }
          default:
            break; // acknowledged, not otherwise handled — Stripe sends many more event types than we subscribe to in the dashboard, but a broader "listen to everything" webhook config would land here too.
        }
      } catch (err) {
        req.log.error({ err, eventType: event.type, eventId: event.id }, 'billing webhook handler failed');
        return reply.status(500).send(); // real failure: let Stripe retry, not a permanent 2xx ack of a half-applied change
      }

      return reply.status(200).send({ received: true });
    });
  });
}
