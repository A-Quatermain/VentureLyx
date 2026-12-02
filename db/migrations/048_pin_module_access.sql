-- Venturelyx :: 048_pin_module_access
--
-- Explicit, idempotent pin of every billable module to true for the 7
-- orgs confirmed to need it before 049's default flip (missing key ->
-- disabled) ships: the 4 pre-entitlements demo orgs (CampusPath,
-- Atletico South Florida FC, N&P Pools, GeoDyn Parking), the 2
-- internal_monthly orgs (Amber Cove, AC of South Florida), and IT Local
-- Biz (staff admin-grant, audit_log confirms a platform-staff actor
-- toggled it on through the normal per-org admin console on 2026-11-09,
-- not the "missing key" default — see the chat response this shipped
-- with for the full trace).
--
-- Every one of these orgs already carries operate/scaleseo/grow/
-- reviews/ai_team as explicit true today; this migration changes nothing
-- in practice. It exists so the "don't lock out who should keep access"
-- step is a reproducible part of this deploy, not a fact that happens to
-- be true of today's data. jsonb `||` merge, not a replace — any other
-- key on these rows (build, source, leadsource, settings-unrelated
-- future keys) is left exactly as it is.
--
-- Three 21 Inc. (itlocalbiz.com, status='prospect') is deliberately NOT
-- in this list — modules={}, no membership was ever created on it, and
-- it should stay with nothing.

BEGIN;

UPDATE organizations
SET modules = modules || '{"operate": true, "scaleseo": true, "grow": true, "reviews": true, "ai_team": true}'::jsonb,
    updated_at = now()
WHERE id IN (
  '7877a6af-4acf-4ac9-b7e5-8302eeddf617', -- CampusPath
  'bef2778d-5dec-4264-ae08-f790be7b9fb5', -- Atletico South Florida FC
  'e8ee6112-24ae-462a-b3de-a70cc288a259', -- N&P Pools
  'eaaafc16-a0b4-4dc4-bf2b-e122ef216d1c', -- GeoDyn Parking
  '969e909c-3aab-4d6c-b312-7716487cddc7', -- Amber Cove
  'afbde5e9-b728-4335-99ce-03ad7f62038c', -- AC of South Florida
  '69a5a8d0-8719-4911-9d38-e2eb29154b55'  -- IT Local Biz
)
AND deleted_at IS NULL;

COMMIT;
