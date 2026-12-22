-- Venturelyx :: 065_leadsource_lead_detail_multi_source
--
-- LeadSource nationwide-expansion task, item 1: one normalized lead
-- schema across states. leadsource_lead_detail (040_leadsource.sql) only
-- ever projected Florida Sunbiz's own raw field names
-- (corp_name/filing_type/addr1/...) — this replaces that with a CASE per
-- l.source, one arm per source in workers/leadsource/sources.py's
-- SOURCES registry, so a non-FL lead's business name/address/etc. are
-- not silently NULL. Field names here were read directly off a live
-- sample row from each dataset (same verification as
-- 063_leadsource_state_catalog_research.sql), not taken from
-- documentation.
--
-- New: county, projected directly for the three sources whose data
-- actually carries it (FL's fictitious-name file, NY, PA — confirmed
-- per source) — NULL for county-less sources (FL's own corporate file,
-- CO, CT), which the owner-facing API still matches by zip/city instead,
-- same as before.
--
-- security_invoker=true kept — 001_platform_core.sql's own header on
-- this exact pattern still applies: without it this view bypasses RLS
-- for every caller, not just the one it's re-created for.

BEGIN;

CREATE OR REPLACE VIEW leadsource_lead_detail WITH (security_invoker = true) AS
  SELECT
    l.id, l.org_id, l.source, l.source_id, l.enrichment_status,
    l.first_seen_at, l.last_seen_at,

    CASE l.source
      WHEN 'fl_sunbiz_cor' THEN r.raw->>'corp_name'
      WHEN 'fl_sunbiz_fic' THEN r.raw->>'name'
      WHEN 'co_opendata'   THEN r.raw->>'entityname'
      WHEN 'ny_opendata'   THEN r.raw->>'current_entity_name'
      WHEN 'ct_opendata'   THEN r.raw->>'name'
      WHEN 'pa_opendata'   THEN r.raw->>'business_name'
    END AS business_name,

    CASE l.source
      WHEN 'fl_sunbiz_cor' THEN r.raw->>'filing_type'
      WHEN 'co_opendata'   THEN r.raw->>'entitytype'
      WHEN 'ny_opendata'   THEN r.raw->>'entity_type'
      WHEN 'ct_opendata'   THEN r.raw->>'business_type'
      WHEN 'pa_opendata'   THEN r.raw->>'typeofbusinessregistration'
    END AS business_type,

    CASE l.source
      WHEN 'fl_sunbiz_cor' THEN r.raw->>'addr1'
      WHEN 'co_opendata'   THEN r.raw->>'principaladdress1'
      WHEN 'ny_opendata'   THEN r.raw->>'dos_process_address_1'
      WHEN 'ct_opendata'   THEN r.raw->>'billingstreet'
      WHEN 'pa_opendata'   THEN r.raw->>'address_line1'
    END AS principal_address,

    CASE l.source
      WHEN 'fl_sunbiz_cor' THEN r.raw->>'city'
      WHEN 'co_opendata'   THEN r.raw->>'principalcity'
      WHEN 'ny_opendata'   THEN r.raw->>'dos_process_city'
      WHEN 'ct_opendata'   THEN r.raw->>'billingcity'
      WHEN 'pa_opendata'   THEN r.raw->>'city'
    END AS principal_city,

    CASE l.source
      WHEN 'fl_sunbiz_cor' THEN r.raw->>'state'
      WHEN 'fl_sunbiz_fic' THEN 'FL'
      WHEN 'co_opendata'   THEN r.raw->>'principalstate'
      WHEN 'ny_opendata'   THEN r.raw->>'dos_process_state'
      WHEN 'ct_opendata'   THEN r.raw->>'billingstate'
      WHEN 'pa_opendata'   THEN r.raw->>'state'
    END AS principal_state,

    CASE l.source
      WHEN 'fl_sunbiz_cor' THEN r.raw->>'zip'
      WHEN 'co_opendata'   THEN r.raw->>'principalzipcode'
      WHEN 'ny_opendata'   THEN r.raw->>'dos_process_zip'
      WHEN 'ct_opendata'   THEN r.raw->>'billingpostalcode'
      WHEN 'pa_opendata'   THEN r.raw->>'zip'
    END AS principal_zip,

    CASE l.source
      WHEN 'fl_sunbiz_cor' THEN r.raw->>'file_date'
      WHEN 'co_opendata'   THEN r.raw->>'entityformdate'
      WHEN 'ny_opendata'   THEN r.raw->>'initial_dos_filing_date'
      WHEN 'ct_opendata'   THEN r.raw->>'date_registration'
      WHEN 'pa_opendata'   THEN r.raw->>'creationdate'
    END AS file_date,

    CASE l.source
      WHEN 'fl_sunbiz_cor' THEN r.raw->>'ra_name'
      WHEN 'co_opendata'   THEN r.raw->>'agentorganizationname'
      WHEN 'ny_opendata'   THEN r.raw->>'dos_process_name'
    END AS registered_agent_name,

    CASE l.source
      WHEN 'fl_sunbiz_cor' THEN r.raw->>'ra_type'
    END AS registered_agent_type,

    -- No officer fields projected here, ever — officer home addresses
    -- (and names) stay inside leadsource_raw_records.raw, reachable only
    -- by the worker role and platform staff, never through this view.
    NULL::text AS phone,
    NULL::text AS email,

    -- County, only where the source's own data actually carries it
    -- (confirmed per source, not derived) — city/zip-granularity
    -- sources (FL's cor file, CO, CT) stay NULL here, same as before
    -- this migration; the owner-facing matching logic handles those via
    -- zip/city instead, not this column. Appended last, not alongside
    -- the other address fields above, because CREATE OR REPLACE VIEW
    -- only allows a new column at the end of the list — it cannot
    -- reorder or insert among existing ones.
    CASE l.source
      WHEN 'fl_sunbiz_fic' THEN r.raw->>'county'
      WHEN 'ny_opendata'   THEN r.raw->>'county'
      WHEN 'pa_opendata'   THEN r.raw->>'shortcountyname'
    END AS county
  FROM leadsource_leads l
  JOIN leadsource_raw_records r ON r.source = l.source AND r.source_id = l.source_id;

COMMIT;
