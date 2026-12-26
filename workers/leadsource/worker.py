"""
Venturelyx :: LeadSource worker.

    claim (staff mode) -> download+parse+upsert raw (restricted role)
                        -> fan out into each enabled org's leads (tenant mode)

One job kind: leadsource.ingest. Enqueued once/workday by
scripts/leadsource_due.py (host cron, after the Sunbiz file posts), not
scheduled from inside this process — same split as workers/seo's own
crawl jobs (cron enqueues, the worker just claims and runs whatever's
queued).
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import signal
import sys
import time
import traceback
from datetime import date

import db
import enrich
import ingest
import quarterly

logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)-7s %(name)s %(message)s")
log = logging.getLogger("vx.leadsource.worker")

KINDS = ["leadsource.ingest", "leadsource.enrich", "leadsource.quarterly_backfill"]
POLL_SECONDS = int(os.environ.get("POLL_SECONDS", "30"))
_stop = False


def _handle_signal(signum, _frame):
    global _stop
    log.info("signal %s received; finishing current job then exiting", signum)
    _stop = True


def parse_target_date(payload: dict | None) -> date | None:
    """payload.target_date, if the job carries one, is honored explicitly
    — it wasn't being read at all before this fix, so every ingest job
    silently ran against "most recent workday as of whenever the worker
    actually claims it" regardless of what date the job was enqueued
    for. Harmless for the normal same-morning cron case (claimed within
    seconds of being queued), but wrong for a deliberate catch-up job
    enqueued for a specific past date, or any job that sits queued
    across a day boundary before being claimed."""
    payload = payload or {}
    return date.fromisoformat(payload["target_date"]) if payload.get("target_date") else None


def run_job(conn, job: dict) -> None:
    if job["kind"] == "leadsource.enrich":
        result = enrich.run_enrichment_job(conn, job)
        log.info("enrich result: %s", json.dumps({"org_id": result["org_id"], "counts": result["counts"],
                                                    "total_elapsed_s": result["total_elapsed_s"]}))
        return

    if job["kind"] == "leadsource.quarterly_backfill":
        result = quarterly.run_quarterly_backfill_job(conn, job)
        log.info("quarterly backfill result: %s", json.dumps(result))
        return

    result, error = None, None
    try:
        raw_conn = db.connect_raw()
        try:
            result = ingest.run_ingest(conn, raw_conn, target_date=parse_target_date(job["payload"]))
            log.info("ingest result: %s", json.dumps(result))
        finally:
            raw_conn.close()
    except Exception as e:
        result = getattr(e, "result", None)
        error = str(e) or type(e).__name__
        raise
    finally:
        report_ingest_health(conn, result, error)


def report_ingest_health(conn, result: dict | None, error: str | None) -> None:
    """Best-effort: a health write must never change the job's own outcome."""
    detail = None
    if result:
        detail = f"{result['target_date']}: " + ", ".join(f"{k} {n}" for k, n in result["fetched"].items())
        if result["no_file"]:
            detail += f" (nothing posted: {', '.join(result['no_file'])})"
    try:
        db.record_cron_health(conn, "leadsource_ingest", error, detail)
    except Exception as e:
        log.error("could not record ingest health: %s", e)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--once", action="store_true")
    args = ap.parse_args()

    signal.signal(signal.SIGTERM, _handle_signal)
    signal.signal(signal.SIGINT, _handle_signal)

    conn = db.connect()
    log.info("leadsource-worker ready, kinds=%s", KINDS)
    idle = 0

    while not _stop:
        try:
            db.reap_stalled(conn, KINDS)
            job = db.claim_job(conn, KINDS)
            if not job:
                if args.once:
                    log.info("no queued jobs")
                    return 0
                idle += 1
                time.sleep(POLL_SECONDS)
                continue

            idle = 0
            log.info("claimed job %s kind=%s", job["id"], job["kind"])
            try:
                with db.HeartbeatThread(db.connect, job["id"]):
                    run_job(conn, job)
                db.finish_job(conn, job["id"])
            except Exception:
                err = traceback.format_exc()
                log.error("job %s failed:\n%s", job["id"], err)
                db.finish_job(conn, job["id"], error=err)

            if args.once:
                return 0
        except Exception as e:
            log.error("database error, reconnecting in 5s: %s", e)
            try:
                conn.close()
            except Exception:
                pass
            time.sleep(5)
            conn = db.connect()

    log.info("worker stopped cleanly")
    return 0


if __name__ == "__main__":
    sys.exit(main())
