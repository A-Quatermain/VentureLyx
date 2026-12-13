# Venturelyx — 7-day trial on the Platform tier (design)

BUILT. `trial_period_days: 7` on checkout, the Grow block, the trial AI
cap, the day-8 lock/unlock branch, the 30-day retention sweep, and the
header trial banner are all live — see routes/billing.ts,
lib/billingEntitlements.ts, plugins/context.ts, worker/growWorker.ts,
scripts/sweepLockedOrgs.ts, and web/src/components/AppShell.tsx.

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
  `'trialing'`. **Decided:** the trial grants whichever tier the person
  actually chose at checkout (Platform, Growth Partner, Launch & Growth,
  or Founding) via the normal `LOOKUP_KEY_MODULES` mapping for that
  tier — not hardcoded to Operate-only.
- Grow sending stays blocked **regardless of tier**, including for a
  tier whose paid entitlement would otherwise include Grow. This has to
  be **explicit and defensive**, not just "Grow isn't in this tier's
  module list": a check at the top of `grow.ts`'s existing file-wide
  `moduleGate` hook — `if (subscription.status === 'trialing') block`,
  independent of whatever `modules.grow` says. One line, same
  attachment point as the existing hook.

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
- **Decided:** if the charge fails, lock **immediately** — no grace
  period, unlike the existing `past_due` philosophy for a renewal
  charge. This needs a new branch in the webhook handler distinguishing
  "this subscription's first-ever charge, coming out of `trialing`"
  (immediate lock) from "a renewal charge on an already-active
  subscription" (today's `past_due` grace period stays unchanged for
  that case).
- **Decided:** on lock, the org's data is kept for **30 days**, not
  deleted immediately — a corrected card within that window can still
  recover the account. Needs a scheduled job (same shape as any other
  nightly cron here) checking for orgs locked >30 days and only then
  running the real delete (`lib/orgDelete.ts`'s `deleteOrganization()`,
  built during the credential-rotation work, already does the actual
  teardown — this would just be the thing that calls it on a timer).

## Decision points (summary)

1. ~~Does the trial grant *only* what Platform tier grants (Operate), or
   a broader "try everything" preview restricted just by the two named
   rules?~~ **Decided:** the trial grants whichever tier was actually
   chosen at checkout (not Platform-only) — Grow sending stays blocked
   and the AI allowance stays capped regardless of tier, same as
   originally designed, just applied on top of the real selected tier
   rather than assuming Platform.
2. ~~On a failed day-8 charge: reuse the existing `past_due` grace
   period, or a stricter immediate lock?~~ **Decided:** immediate lock,
   no grace period, on a failed day-8 charge — a deliberate departure
   from the existing `past_due` philosophy, specific to trial
   conversions. Data is kept for 30 days before deletion, so a
   relapsed/corrected card can still recover the account within that
   window.

## Status

**Not built.** These decisions are recorded for when this is picked up;
no code changes accompany this document.
