# Venturelyx — 7-day trial on the Platform tier (design)

DESIGN ONLY — nothing in this document has been built. Grounded in what
already exists in the codebase today; no code changes accompany it.

## Trial mechanics (Stripe side)

- `routes/billing.ts`'s `POST /billing/checkout` creates a standard
  Checkout Session (`mode: 'subscription'`). Add
  `subscription_data.trial_period_days: 7` for the `platform_monthly`
  lookup key specifically.
- Card required is the **default** Stripe Checkout behavior for
  subscription-mode sessions — it only skips card collection if you
  explicitly set `payment_method_collection: 'if_required'`, which this
  code doesn't. Nothing to add there, just don't add that override.
- This hooks into the existing self-serve funnel at `growthScans.ts`'s
  `POST /growth-scan/self-service` → checkout, the real "Platform
  signup" path (distinct from the generic `/auth/register`+`/orgs` path
  closed off in the module-defaults fix — that one has no Stripe step at
  all and shouldn't get a trial).

## Day 0–7: what the trial actually grants

- `billingEntitlements.ts`'s `ACCESS_GRANTING_STATUSES` already includes
  `'trialing'`, and `LOOKUP_KEY_MODULES.platform_monthly = ['operate']`
  — so a Platform-tier trial, as the architecture stands today, only
  ever grants Operate. Grow, ScaleSEO, Reviews, and `ai_team` are never
  on the table regardless of trial.
- **Decision point, not obvious from the code alone:** does "7-day
  trial" mean trial *exactly* what Platform tier grants (Operate only —
  in which case "no Grow sending" is already true by construction,
  nothing to build), or does it mean a broader preview of the whole
  product gated only by the two named restrictions (Grow sending, AI
  cap)? Default to the narrow reading (Operate-only, matching what
  they'd actually pay for) unless a broader "try everything" trial is
  wanted — that's a bigger, separate design.
- Either way, the Grow restriction should be **explicit and
  defensive** rather than rely on it falling out of today's tier mapping
  (which could change): a check at the top of `grow.ts`'s existing
  file-wide `moduleGate` hook — `if (subscription.status === 'trialing')
  block`, independent of whatever `modules.grow` happens to say. One
  line, same attachment point as the existing hook.

## AI usage cap during trial

- Reuse what's already there: `ai_settings.ai_spend_cap_monthly`
  (`routes/settings.ts`, `lib/ai.ts`'s `resolveAIContext`/`capExceeded`)
  is already checked on every AI route and already degrades gracefully
  (`CAP_MESSAGE`, not an error). Set it to a conservative value (e.g.
  $5) automatically the moment a trial subscription is created — zero
  new enforcement code, just one write at trial-start.

## Day 8: convert or lock

- If the card charges successfully, Stripe flips the subscription to
  `active` — the existing webhook path (`syncEntitlements`) handles this
  exactly like any other renewal, no new code.
- If the charge fails, Stripe's default behavior (no
  `trial_settings.end_behavior` override) is `past_due`, then dunning
  retries, then eventually `canceled`. **`past_due` is already in
  `ACCESS_GRANTING_STATUSES`** — today's grace-period philosophy ("a
  failed card shows a banner, it does not lock anything," per that
  file's own comment) would apply unchanged to a failed trial conversion
  too.
- **Second decision point:** is a grace period right for a trial-to-paid
  failure, or should day 8 lock immediately on any payment failure
  (stricter, since trial abuse risk differs from an existing paying
  customer's card declining)? Reusing the existing `past_due` grace
  period is the smaller change (nothing new); a hard lock needs a new
  branch distinguishing "first-ever charge failed" from "renewal charge
  failed."

## Decision points (summary)

1. Does the trial grant *only* what Platform tier grants (Operate), or a
   broader "try everything" preview restricted just by the two named
   rules?
2. On a failed day-8 charge: reuse the existing `past_due` grace period
   (smaller change), or a stricter immediate lock for trial conversions
   specifically (new code)?
