-- Venturelyx :: 066_leadsource_state_catalog_go_live
--
-- LeadSource nationwide-expansion task, item 2/4: CO/NY/CT/PA now have
-- real, tested ingest adapters (workers/leadsource/sources.py's
-- SOURCES registry — SocrataSource instances verified end-to-end
-- against each state's live API, not just the terms/volume research in
-- 063). access flips from 'planned' to 'available' only for these four
-- — OR and HI stay 'planned' (OR: cadence claim contradicted itself on
-- live inspection; HI: no official bulk source exists at all).

BEGIN;

UPDATE leadsource_state_catalog SET access = 'available', updated_at = now()
 WHERE state IN ('CO', 'NY', 'CT', 'PA');

COMMIT;
