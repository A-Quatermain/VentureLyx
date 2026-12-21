-- Venturelyx :: 060_email_verify_providers
--
-- Part A of the Reviews-session follow-up: email verification becomes a
-- provider interface instead of a ZeroBounce-only integration. ZeroBounce
-- stays; MillionVerifier and NeverBounce join as two more optional,
-- per-org BYO keys, same table (email_verify_provider_keys,
-- 056_email_verify_provider_key.sql) and same encrypted-at-rest shape —
-- only the provider CHECK constraint needs to widen. An org can hold a
-- saved key for more than one provider at once (the unique index is
-- already (org_id, provider), not (org_id)); which one is actually used
-- is a separate choice, not implied by "most recently saved."
--
-- That choice lives in organizations.settings (jsonb), same place
-- google_review_url and lead_alerts_enabled already live — one new key,
-- email_verify_active_provider, default unset. Unset is read by the app
-- as 'zerobounce': every org that already saved a ZeroBounce key before
-- this migration keeps working with zero config change, which a
-- NULL-defaults-to-null-provider reading would have silently broken.

BEGIN;

ALTER TABLE email_verify_provider_keys DROP CONSTRAINT email_verify_provider_keys_provider_check;
ALTER TABLE email_verify_provider_keys ADD CONSTRAINT email_verify_provider_keys_provider_check
  CHECK (provider IN ('zerobounce', 'millionverifier', 'neverbounce'));

COMMIT;
