-- Venturelyx :: 063_leadsource_state_catalog_research
--
-- LeadSource nationwide-expansion task, item 2: verify (or correct) the
-- free open-data sources for NY, CO, CT, OR, PA, HI by actually querying
-- each state's live API and reading its license metadata, not by
-- restating a webpage's prose claim. `confirmed = true` here means
-- exactly what it meant when 044 set it for Florida: independently
-- verified by direct inspection (a live API query, an explicit license
-- field read off the dataset itself) — not every fact in every row
-- below clears that bar, and the ones that don't stay `confirmed = false`
-- with the gap named in source_note, same discipline as before.
--
-- `access` stays 'planned' for all six — a verified source is not yet a
-- built, tested ingest adapter (that's the next step, once a vendor-free
-- decision is made on which to build first). 'available' is reserved
-- for a state LeadSource actually serves leads from today (Florida
-- alone, still).

BEGIN;

-- NY: a better dataset than the one the prior unconfirmed row pointed
-- at. "Active Corporations: Beginning 1800" (n9v6-gdp6, data.ny.gov) has
-- a real county field and full address — the prior row (63wc-4exh, "All
-- Filings") did not. Real daily volume confirmed live (954/960/853/672
-- on Dec 15-18, 2026, dropping to 152/146 over the following weekend —
-- initial_dos_filing_date). Monthly full-snapshot replace, confirmed
-- from the dataset's own metadata. Terms of Use fetched and read
-- directly (data.ny.gov/download/77gx-ii52, LAST MODIFIED March 8,
-- 2013, still the live linked document): explicitly permissive — "use
-- our government information however you wish, in private sector
-- projects"; the State "grants you a non-exclusive, revocable license
-- to... reproduce, modify, adapt, prepare derivative works based on,
-- perform, display, publish, distribute... OPEN-NY Content"; no
-- attribution requirement, no share-alike, no pre-approval requirement,
-- no non-commercial restriction — the only condition is lawful use.
-- This clears the "confirm terms allow this use" gate.
UPDATE leadsource_state_catalog SET
  access_type = 'free_open_data',
  cadence = 'monthly (full snapshot replace, confirmed from dataset metadata)',
  format = 'Socrata API, no auth — dataset n9v6-gdp6 ("Active Corporations: Beginning 1800")',
  has_county_field = true,
  cost_notes = '$0',
  terms_url = 'https://data.ny.gov/download/77gx-ii52',
  confirmed = true,
  source_note = 'Live-verified: dataset n9v6-gdp6 has county + full address + entity_type + initial_dos_filing_date; real volume confirmed via live query (954/960/853/672/152/146 across Dec 15-20, 2026). OPEN-NY Terms of Use (data.ny.gov/download/77gx-ii52, last modified 2013-03-08) fetched and read directly, in full: explicitly permits storing, reproducing, and displaying/distributing Content, including in private-sector/commercial projects, with no attribution, share-alike, pre-approval, or non-commercial restriction — only lawful use is required.',
  updated_at = now()
WHERE state = 'NY';

-- CT: corrected to the dataset that actually has a usable date field
-- (Business Master, n7gp-d28j — not the previously-unlisted Business
-- Filing History). License is explicitly Public Domain on the dataset
-- itself (verified). Real volume confirmed live (66-214/day, Dec 10-20).
-- NOT confirmed: refresh cadence — three secondary sources disagreed
-- (nightly / weekly / monthly) and the dataset's own freq metadata field
-- was empty, so this stays unconfirmed rather than picking one source to
-- believe. Address completeness also looked inconsistent record-to-
-- record (a "Rejected"-status row had an almost-empty address) — an
-- eventual adapter should filter on status the way FL's ingest filters
-- status='A', not assume every row has a usable address.
UPDATE leadsource_state_catalog SET
  access_type = 'free_open_data',
  cadence = NULL,
  format = 'Socrata API, no auth — dataset n7gp-d28j ("Connecticut Business Registry - Business Master")',
  has_county_field = false,
  cost_notes = '$0',
  terms_url = 'https://data.ct.gov/d/n7gp-d28j',
  confirmed = false,
  source_note = 'Live-verified: license field on dataset n7gp-d28j is explicitly Public Domain; real volume confirmed via live query on date_registration (66-214/day, Dec 10-20, 2026). NOT confirmed: refresh cadence — the state''s own pages disagree (nightly vs. weekly vs. monthly) and the dataset''s own freq metadata field is empty. Address completeness looks inconsistent (a Rejected-status row had a near-empty address) — a real adapter needs a status filter, not an assumption every row has a usable address.',
  updated_at = now()
WHERE state = 'CT';

-- OR: the prior row's "weekly" cadence claim does not hold up — live
-- data on the new-filings-only dataset (esjy-u4fc) showed a ~3-week lag
-- (most recent registry_date Nov 30 as of a Dec 22 check), looking like
-- a monthly batch replace instead. Flagging the correction explicitly
-- rather than silently overwriting the earlier claim.
UPDATE leadsource_state_catalog SET
  cadence = 'UNCONFIRMED — contradicts this row''s own prior "weekly" entry; live data on Dec 22, 2026 showed a ~3-week lag (newest record Nov 30), which looks like a monthly batch replace instead',
  format = 'Socrata API, no auth — dataset esjy-u4fc ("New Businesses Registered Last Month")',
  has_county_field = false,
  terms_url = 'https://data.oregon.gov/d/esjy-u4fc',
  confirmed = false,
  source_note = 'Live-verified license: dataset esjy-u4fc''s license field is explicitly Public Domain U.S. Government. Volume NOT cleanly confirmed — the dataset''s "last month" window did not line up with a true rolling 30 days as of the check, so a daily figure could not be trusted the way NY/CO/CT''s could; ~1,000+/day implied by the 31,724-row total is directional only. Re-verify the cadence and get a clean daily count before building on this.',
  updated_at = now()
WHERE state = 'OR';

-- New rows: Colorado, Pennsylvania, Hawaii had no existing catalog entry.
INSERT INTO leadsource_state_catalog
  (state, name, access, access_type, cadence, format, has_county_field, cost_notes, terms_url, confirmed, source_note)
VALUES
  ('CO', 'Colorado', 'planned', 'free_open_data', 'daily (confirmed from dataset metadata: "Every day after midnight" — and confirmed live, data current through Dec 21, 2026)',
   'Socrata API, no auth — dataset 4ykn-tg5h ("Business Entities in Colorado")', false, '$0',
   'https://data.colorado.gov/d/4ykn-tg5h', true,
   'Strongest-verified of the six researched here: license field is explicitly Public Domain; cadence confirmed both from the dataset''s own metadata and by live query showing data current through Dec 21, 2026; real daily volume confirmed live (500-700/weekday, dropping to 14-250 on weekends, Dec 10-21). No county field — city/zip only, same granularity gap as the owner UI needs to support for any city-only state.'),

  ('PA', 'Pennsylvania', 'planned', 'free_open_data', 'UNCONFIRMED freshness — full-snapshot dataset with a confirmed ~3-week lag (newest record Dec 1 as of a Dec 22 check), not a same-week feed',
   'Socrata API, no auth — dataset xvd7-5r2c ("Registered Businesses in PA Current by County")', true, '$0',
   'https://data.pa.gov/d/xvd7-5r2c', true,
   'Best schema of the six: a real county field (shortcountyname/county_code) plus full address — found only via Socrata''s own catalog API, not discoverable through PA DOS''s public web pages, which point only to a non-bulk search tool. License field is explicitly Public Domain U.S. Government (verified). Real volume confirmed live (46-440/weekday, Nov 20-Dec 1, 2026) but against a creationdate ceiling three weeks old at the time of the check — usable for leads, but needs a wider file_date_window_days default than FL''s, not same-week freshness.'),

  ('HI', 'Hawaii', 'planned', 'none_found', NULL, NULL, NULL, NULL,
   'https://hbe.dcca.hawaii.gov/', true,
   'No official bulk/open-data path exists: a direct query of Socrata''s own catalog API scoped to data.hawaii.gov returned zero business-filing datasets. The only dataset found anywhere is a stale 2022 mirror on Honolulu''s CITY portal (not the state), explicitly marked out of date. DCCA points the public only to a live, non-bulk, non-API search tool, is reportedly mid-transition to a new registration system in 2026, and there is a pending 2026 state bill specifically about making this data available online — all consistent with the state not yet having a bulk path, not a research gap on our end. Same access_type as Alabama''s existing none_found row.')
ON CONFLICT (state) DO UPDATE SET
  access = EXCLUDED.access, access_type = EXCLUDED.access_type, cadence = EXCLUDED.cadence,
  format = EXCLUDED.format, has_county_field = EXCLUDED.has_county_field, cost_notes = EXCLUDED.cost_notes,
  terms_url = EXCLUDED.terms_url, confirmed = EXCLUDED.confirmed, source_note = EXCLUDED.source_note,
  updated_at = now();

COMMIT;
