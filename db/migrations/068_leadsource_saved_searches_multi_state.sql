-- Venturelyx :: 068_leadsource_saved_searches_multi_state
--
-- LeadSource nationwide-expansion task, follow-up: generalizes the
-- ad-hoc/saved search builder (041_leadsource_saved_searches.sql) past
-- Florida. That table's `states text[]` column was deliberately shaped
-- for this from the start ("exists for the shape v2's multi-state
-- catalog will eventually need" — 041's own header) and needs no change.
--
-- `cities` is new: counties only make sense for the county-granularity
-- sources (FL, NY, PA); Colorado and Connecticut have no county field at
-- all and are matched by city instead (same split as
-- leadsource_state_settings, 064_leadsource_multi_state_settings.sql). A
-- saved search spanning both kinds of state needs both lists at once.

BEGIN;

ALTER TABLE leadsource_saved_searches ADD COLUMN cities text[] NOT NULL DEFAULT '{}';

COMMIT;
