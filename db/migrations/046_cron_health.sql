-- Venturelyx :: 046_cron_health
--
-- A failed cron run (scripts/leadsource_due.py, scripts/leadsource_quarterly_due.py,
-- scripts/crawl.py) surfaced ONLY in that job's own per-run log file —
-- confirmed live: a password/role mismatch broke the LeadSource crons
-- silently for three days before anyone asked. logs/cron-alerts.log
-- (scripts/cron_common.py) is the last-resort signal for a total
-- connection failure (nothing can be written to the DB in that case
-- either way), but this table is the one an admin actually looks at —
-- every cron run, success or failure, upserts its own row here, and the
-- absence of a recent update is itself the signal for the one failure
-- mode (can't connect at all) that can't write an explicit error.
--
-- Not a tenant table — platform-wide operational status, same reason
-- leadsource_state_catalog has no org_id. No RLS; default grants are
-- fine (the cron scripts connect as the app role now, same as
-- everything else — see scripts/leadsource_due.py's own header).

BEGIN;

CREATE TABLE cron_health (
  job_name         text PRIMARY KEY,
  last_attempt_at  timestamptz,
  last_success_at  timestamptz,
  last_error       text,
  updated_at       timestamptz NOT NULL DEFAULT now()
);

COMMIT;
