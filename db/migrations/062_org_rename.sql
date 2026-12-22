-- =============================================================================
-- 062_org_rename.sql
--
-- Company rename feature. organizations.name is already read live
-- everywhere (header, emails, AI drafts, reports — confirmed, nothing
-- caches it), so renaming needs no propagation logic. organizations.
-- legal_name already exists (001_platform_core.sql) but has never been
-- wired up anywhere — no new column needed for it.
--
-- The one new thing: previous_name, set each time a rename actually
-- changes the name, so the admin org detail page can show "(formerly
-- ...)" without parsing audit_log's diff jsonb for display. audit_log
-- still holds the full rename history; this is just the latest one,
-- surfaced cheaply.
-- =============================================================================

BEGIN;

ALTER TABLE organizations
  ADD COLUMN previous_name text;

COMMIT;
