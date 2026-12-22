-- Venturelyx :: 064_leadsource_multi_state_settings
--
-- LeadSource nationwide-expansion task, item 1/4: leadsource_settings
-- (040_leadsource.sql) has no `state` column at all — one implicit row
-- per org, always meant as Florida. Replaces that assumption with one
-- row per (org, state): an org can now enable any number of states, each
-- with its own region filter. counties stays for county-granularity
-- states (FL, NY, PA — confirmed to carry a real county field);
-- cities is new, for the city-only states (CO, CT — confirmed to have
-- no county field at all). filing_types/include_dba are FL-Sunbiz-
-- specific concepts (DOMP/FLAL/FORP/FORL codes; the separate
-- fictitious-name file) kept only because SunbizCorSource/SunbizFicSource
-- still read them — unused, harmless defaults for every other source.
--
-- leadsource_settings itself is kept, NOT dropped: never a hard
-- migration-time data loss for a table a prior app version still has a
-- read/write path for mid-deploy. Nothing new reads or writes it after
-- this migration — routes/leadsource.ts and ingest.py move to this
-- table in the same deploy.

BEGIN;

CREATE TABLE leadsource_state_settings (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  state                 char(2) NOT NULL,
  counties              text[] NOT NULL DEFAULT '{}',
  cities                text[] NOT NULL DEFAULT '{}',
  filing_types          text[] NOT NULL DEFAULT '{}',
  file_date_window_days int NOT NULL DEFAULT 30,
  include_dba           boolean NOT NULL DEFAULT false,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  updated_by            uuid REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (org_id, state)
);
CREATE INDEX leadsource_state_settings_org_idx ON leadsource_state_settings (org_id);

CALL app.apply_tenant_rls();

-- Backfill: every org's existing single-state (implicitly FL) settings
-- row becomes its first leadsource_state_settings row.
INSERT INTO leadsource_state_settings (org_id, state, counties, filing_types, file_date_window_days, include_dba, updated_at, updated_by)
SELECT org_id, 'FL', counties, filing_types, file_date_window_days, include_dba, updated_at, updated_by
FROM leadsource_settings
ON CONFLICT (org_id, state) DO NOTHING;

-- Every org with LeadSource enabled but no leadsource_settings row at all
-- (relying on ingest.py's hardcoded Broward/Palm Beach defaults) gets an
-- explicit FL row with those same defaults, so the defaults live in data
-- now, not scattered across ingest.py/routes/leadsource.ts fallbacks.
INSERT INTO leadsource_state_settings (org_id, state, counties, filing_types, file_date_window_days, include_dba)
SELECT o.id, 'FL', ARRAY['BROWARD','PALM BEACH'], ARRAY['DOMP','FLAL','FORP','FORL'], 7, false
FROM organizations o
WHERE o.modules->>'leadsource' = 'true' AND o.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM leadsource_state_settings s WHERE s.org_id = o.id AND s.state = 'FL');

COMMIT;
