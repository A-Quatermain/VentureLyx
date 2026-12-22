-- Venturelyx :: 070_uptime_checks
--
-- Part 2 of the 2026-12-22 ops brief: every-5-minutes uptime checks for
-- venturelyx.com, app.venturelyx.com, api.venturelyx.com/health, and
-- /growth-scan (api/src/scripts/uptimeCheck.ts), with history for the
-- admin health page (routes/admin.ts's GET /admin/cron-health card).
--
-- Not a tenant table — platform-wide operational status, same reasoning
-- as cron_health (046_cron_health.sql): no org_id, no RLS, default
-- grants are fine since the checking script connects as the app role.
--
-- No separate "alert state" table: consecutive-failure counts and
-- whether a down/recovery email already went out are both derived from
-- this table's own recent rows (see uptimeCheck.ts) rather than tracked
-- redundantly — one source of truth for "what actually happened."

BEGIN;

CREATE TABLE uptime_checks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target       text NOT NULL,
  checked_at   timestamptz NOT NULL DEFAULT now(),
  up           boolean NOT NULL,
  status_code  int,
  response_ms  int,
  error        text
);
CREATE INDEX ON uptime_checks (target, checked_at DESC);

COMMIT;
