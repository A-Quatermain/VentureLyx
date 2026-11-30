#!/usr/bin/env python3
"""
Venturelyx :: queue the daily LeadSource ingest.

    python3 scripts/leadsource_due.py --due

Cron-invoked, once per workday, after the Sunbiz file posts (observed in
Phase 1: ~22:00-23:00 Eastern) — same split as scripts/crawl.py: this
script only enqueues, workers/leadsource/worker.py claims and runs it.
dedupe_key is keyed on the target workday, so a second run the same day
(a retried cron tick, say) is a no-op, not a duplicate ingest.

Connects as the APP role (venturelyx_app / APP_DB_USER), not the bare
Postgres superuser this script originally used — that superuser's own
password only gets set once, at container/volume init time, and nothing
ever re-syncs it after a later credential rotation (unlike the app
role's password, which scripts/migrate.sh re-applies via ALTER ROLE on
every run). That drift is exactly what silently broke this cron for
several days running (2026-11-23 through 2026-11-25) — confirmed live:
the app role's own password was correct the whole time this was broken.
The app role isn't a superuser, so it doesn't bypass RLS the way the old
connection implicitly did; app.is_staff is set explicitly instead, the
same way every other platform-wide (org_id IS NULL) write in this
codebase does it (see workers/*/db.py's staff_tx).
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import date, timedelta

import psycopg
from psycopg.rows import dict_row

from cron_common import alert, record_attempt

JOB_NAME = "leadsource_due"


def most_recent_workday(today: date) -> date:
    d = today - timedelta(days=1)
    while d.weekday() >= 5:  # 5=Sat, 6=Sun
        d -= timedelta(days=1)
    return d


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--due", action="store_true", required=True)
    ap.parse_args()

    dsn = os.environ.get("DB_DSN")
    if not dsn:
        alert("leadsource_due", "DB_DSN not set")
        print("FATAL: DB_DSN not set", file=sys.stderr)
        return 1

    # A connection that never opens can't write cron_health either — that
    # case is covered by alert()'s file write plus this job's row simply
    # going stale, visible on the admin dashboard's "Cron health" card
    # (GET /admin/cron-health) without needing an explicit error recorded.
    try:
        conn = psycopg.connect(dsn, row_factory=dict_row, autocommit=True)
    except Exception as e:
        alert("leadsource_due", str(e))
        raise

    try:
        cur = conn.cursor()
        cur.execute("SELECT set_config('app.is_staff', 'on', false)")

        target = most_recent_workday(date.today())
        dedupe_key = f"leadsource.ingest:{target.strftime('%Y%m%d')}"

        cur.execute(
            """INSERT INTO job_queue (org_id, kind, payload, dedupe_key, priority)
               VALUES (NULL, 'leadsource.ingest', %s, %s, 80)
               ON CONFLICT DO NOTHING RETURNING id""",
            (json.dumps({"target_date": target.isoformat(), "trigger": "cron"}), dedupe_key),
        )
        row = cur.fetchone()
        record_attempt(conn, JOB_NAME, success=True)
    except Exception as e:
        alert("leadsource_due", str(e))
        try:
            record_attempt(conn, JOB_NAME, success=False, error=str(e)[:2000])
        except Exception:
            pass  # the connection itself is fine (we're past that try above) but the health write failed too — the file alert still has it
        raise

    if row:
        print(f"queued #{row['id']}  target_date={target.isoformat()}")
    else:
        print(f"skipped — already queued or run for {target.isoformat()}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
