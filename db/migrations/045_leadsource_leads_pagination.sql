-- Venturelyx :: 045_leadsource_leads_pagination
--
-- GET /leadsource/leads orders by first_seen_at DESC (newest discovered
-- first) but leadsource_leads only had an index on (org_id,
-- last_seen_at) — a different column. Harmless at the few-hundred-row
-- scale this table had before the quarterly backfill's fan-out bug
-- (fixed separately — see quarterly.py's own header), but a sequential
-- scan + sort is not "stays fast" at any real scale, and an org that
-- imports several hundred-lead batches over time will get there.

BEGIN;

CREATE INDEX leadsource_leads_org_first_seen_idx ON leadsource_leads (org_id, first_seen_at DESC);

COMMIT;
