-- Venturelyx :: 056_email_verify_provider_key
--
-- Bring-your-own ZeroBounce key, per org. Previously both Grow (verify-on-
-- import, growEmailVerify.ts) and LeadSource (enrich.py) called ZeroBounce
-- through the same platform-wide key (GROW_EMAIL_VERIFY_API_KEY /
-- ZEROBOUNCE_API_KEY env vars). This table replaces both: ZeroBounce charges
-- per lookup, so verification becomes an org's own cost and own credential,
-- same reasoning as leadsource_provider_keys (043_leadsource_provider_keys)
-- for Brave Search. One table, shared by both features, since it's the same
-- credential either way — a Settings > Integrations card, not a per-feature
-- one.
--
-- key_enc/key_iv/key_tag mirrors every other vault-encrypted credential in
-- this app (integrations.credential_enc/iv/tag, 001_platform_core.sql).
-- Soft-revoke (revoked_at), same convention as leadsource_provider_keys and
-- operate_intake_keys — never a hard delete.
--
-- No monthly_search_cap/searches_this_month here (those are Brave-specific
-- search-cost controls); ZeroBounce's own remaining-credits balance is
-- fetched live from its API on "Test key" and just reported back, not
-- locally rate-limited.

BEGIN;

CREATE TABLE email_verify_provider_keys (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id            uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider          text NOT NULL CHECK (provider = 'zerobounce'), -- the only provider today; CHECK makes that explicit rather than implicit
  key_enc           bytea NOT NULL,
  key_iv            bytea NOT NULL,
  key_tag           bytea NOT NULL,
  key_last4         text NOT NULL,
  status            text NOT NULL DEFAULT 'untested' CHECK (status IN ('untested', 'ok', 'invalid', 'error')),
  last_credits      int,
  last_tested_at    timestamptz,
  last_error        text,
  created_by        uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  revoked_at        timestamptz
);
CREATE UNIQUE INDEX email_verify_provider_keys_org_provider_active_idx
  ON email_verify_provider_keys (org_id, provider) WHERE revoked_at IS NULL;

CALL app.apply_tenant_rls();

COMMIT;
