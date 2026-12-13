-- Venturelyx :: 7-day trial lock/unlock bookkeeping, per
-- docs/specs/trial-plan.md's decisions.
--
-- organizations.locked_at: set the moment a trial's first-ever charge
-- fails (api/src/plugins/context.ts's requireProvisioned treats
-- status='paused' as the locked access tier, same attachment point the
-- existing pre-payment lock already uses). Cleared on recovery. The
-- 30-day retention sweep (api/src/scripts/sweepLockedOrgs.ts) reads
-- this to know when 30 days have actually elapsed.
--
-- billing_subscriptions.ever_active_at: set the first time a
-- subscription's status becomes 'active'. This is the only reliable
-- way to tell "this invoice.payment_failed is the trial's first-ever
-- charge" (lock immediately) apart from "this is a renewal charge on a
-- subscription that has billed successfully before" (today's past_due
-- grace period, unchanged) — Stripe's own event/invoice payload carries
-- no such distinction; both cases report the same statuses and the same
-- billing_reason.

ALTER TABLE organizations
  ADD COLUMN locked_at timestamptz;

ALTER TABLE billing_subscriptions
  ADD COLUMN ever_active_at timestamptz;
