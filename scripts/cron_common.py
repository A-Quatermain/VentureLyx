"""
Venturelyx :: shared helper for host-cron scripts.

Not duplicated per-script the way workers/*/db.py is across separate
Docker images — these all run in the same plain host Python environment
(scripts/), so one shared module is the natural choice here.
"""
from __future__ import annotations

import sys
from datetime import datetime, timezone
from pathlib import Path

# One shared file every cron script's failure lands in, separate from each
# job's own routine log — so "did anything break overnight" is one file to
# check instead of N per-job logs, none of which anyone was actually
# watching (confirmed: a password/role mismatch sat silent in
# logs/vx-leadsource-ingest.log for three days — 2026-11-23 through
# 2026-11-25 — before anyone asked).
ALERT_LOG = Path(__file__).resolve().parent.parent / "logs" / "cron-alerts.log"


def alert(script: str, message: str) -> None:
    try:
        ALERT_LOG.parent.mkdir(parents=True, exist_ok=True)
        with ALERT_LOG.open("a") as f:
            f.write(f"{datetime.now(timezone.utc).isoformat()} FAILURE {script}: {message}\n")
    except Exception as e:
        # Never let the alert mechanism itself be why the script's real
        # error doesn't surface — fall back to stderr, which still lands
        # in this job's own per-run log either way.
        print(f"(also failed to write to {ALERT_LOG}: {e})", file=sys.stderr)
