-- Venturelyx :: 058_meta_capi_high_value_leads
--
-- Two unrelated features sharing one migration since both ship together:
--
-- 1) Per-org Meta Pixel + Conversions API integration. Same shape as
--    email_verify_provider_keys (056) -- bring-your-own credential,
--    vault-encrypted, one Settings card -- but Meta needs a few fields
--    ZeroBounce doesn't (dataset/pixel id, optional test_event_code,
--    per-event mapping toggles), so this is its own table rather than
--    overloading that one or the generic `integrations` table (001),
--    whose shape (external_id/credential_enc/scopes) doesn't carry
--    boolean toggles or a test code cleanly.
--
-- 2) High-value lead support on `parties`: a per-org budget threshold
--    (organizations.settings.high_value_budget_threshold -- no column
--    needed, same jsonb convention as lead_alerts_enabled) and, on the
--    party itself, the structured budget range + a persisted
--    is_high_value flag computed once at intake time against whatever
--    the org's threshold was then. Re-evaluating retroactively if an
--    org changes its threshold later is deliberately out of scope --
--    same reasoning as every other point-in-time badge in this app
--    (reply_tag, etc).

BEGIN;

CREATE TABLE meta_capi_integrations (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id             uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  dataset_id         text NOT NULL,
  access_token_enc   bytea NOT NULL,
  access_token_iv    bytea NOT NULL,
  access_token_tag   bytea NOT NULL,
  access_token_last4 text NOT NULL,
  test_event_code    text,
  -- new inbound lead -> Lead; lead moved to Qualified -> QualifiedLead;
  -- deal Won -> Purchase. All on by default once the integration is
  -- saved -- an org that just connected it wants it working, not three
  -- more toggles to find and flip first.
  map_lead           boolean NOT NULL DEFAULT true,
  map_qualified_lead boolean NOT NULL DEFAULT true,
  map_purchase       boolean NOT NULL DEFAULT true,
  status             text NOT NULL DEFAULT 'untested' CHECK (status IN ('untested', 'ok', 'invalid', 'error')),
  last_tested_at     timestamptz,
  last_error         text,
  created_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX meta_capi_integrations_org_idx ON meta_capi_integrations (org_id);

CALL app.apply_tenant_rls();

ALTER TABLE parties
  ADD COLUMN budget_min    numeric(12,2),
  ADD COLUMN budget_max    numeric(12,2),
  ADD COLUMN is_high_value boolean NOT NULL DEFAULT false;
CREATE INDEX parties_high_value_idx ON parties (org_id, is_high_value) WHERE is_high_value AND deleted_at IS NULL;

COMMIT;
