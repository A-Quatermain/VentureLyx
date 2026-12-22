-- Venturelyx :: 067_leadsource_nationwide_provider
--
-- LeadSource nationwide-expansion task, item 3: a pluggable slot for a
-- future paid multi-state filing-data feed. No vendor has been picked —
-- the owner is deciding after comparing coverage and price — so
-- `provider` is NOT constrained to one value the way
-- leadsource_provider_keys.provider is pinned to 'brave'
-- (043_leadsource_provider_keys.sql). Whichever vendor gets chosen,
-- wiring it in later is: register one LeadFilingSource subclass in
-- workers/leadsource/sources.py that reads its key from these two
-- tables (platform one checked first per org's resolved key, see
-- lib/leadSourceNationwideProvider.ts) — no further schema change.
--
-- Two tables because the key can live in either of two places, same
-- shape, different scope:
--   * leadsource_platform_provider_keys — ONE row per provider, set by
--     staff, usable by any org staff has opted in (see the new
--     modules->>'leadsource_nationwide_provider' flag below) that has
--     not pasted its own key. Venturelyx pays the vendor directly for
--     this; not a billing-plan change (hard rule: no price/plan/trial
--     changes) — whether to charge for it, and how, is a decision for
--     later, not something this migration makes.
--   * leadsource_nationwide_provider_keys — an org's own key (BYO),
--     same encrypted-at-rest shape as leadsource_provider_keys. An org
--     with its own key uses it regardless of the opt-in flag — it's
--     paying the vendor itself, not drawing on the platform's quota.

BEGIN;

CREATE TABLE leadsource_platform_provider_keys (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider                text NOT NULL,
  key_enc                 bytea NOT NULL,
  key_iv                  bytea NOT NULL,
  key_tag                 bytea NOT NULL,
  key_last4               text NOT NULL,
  status                  text NOT NULL DEFAULT 'untested' CHECK (status IN ('untested', 'ok', 'invalid', 'quota_exceeded')),
  last_tested_at          timestamptz,
  last_error              text,
  created_by              uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  revoked_at              timestamptz
);
-- One active platform key per provider — same partial-unique,
-- soft-revoke shape as leadsource_provider_keys, for the same reason
-- (a revoked key's existence stays in its own row's history).
CREATE UNIQUE INDEX leadsource_platform_provider_keys_provider_active_idx
  ON leadsource_platform_provider_keys (provider) WHERE revoked_at IS NULL;
-- Not tenant data (no org_id) and staff-only by route-layer check, same
-- treatment as leadsource_state_catalog — no RLS to apply.

CREATE TABLE leadsource_nationwide_provider_keys (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                  uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  provider                text NOT NULL,
  key_enc                 bytea NOT NULL,
  key_iv                  bytea NOT NULL,
  key_tag                 bytea NOT NULL,
  key_last4               text NOT NULL,
  status                  text NOT NULL DEFAULT 'untested' CHECK (status IN ('untested', 'ok', 'invalid', 'quota_exceeded')),
  last_tested_at          timestamptz,
  last_error              text,
  created_by              uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at              timestamptz NOT NULL DEFAULT now(),
  revoked_at              timestamptz
);
CREATE UNIQUE INDEX leadsource_nationwide_provider_keys_org_provider_active_idx
  ON leadsource_nationwide_provider_keys (org_id, provider) WHERE revoked_at IS NULL;

CALL app.apply_tenant_rls();

COMMIT;
