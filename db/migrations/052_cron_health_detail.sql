-- Venturelyx :: cron_health gets a free-form result line.
--
-- last_error already covers "something broke." Some jobs succeed but
-- still have something worth a human reading on the admin Cron health
-- card — a dry-run sweep reporting "3 candidate(s), nothing deleted" is
-- the first case, but this is deliberately generic (not
-- sweep_locked_orgs-specific) so any future job can report one line of
-- context without another migration.

ALTER TABLE cron_health
  ADD COLUMN last_detail text;
