#!/usr/bin/env python3
"""
Venturelyx :: cron_common.record_attempt — repeatable verification script.

    DB_DSN="postgresql://venturelyx_app:<pw>@127.0.0.1:5432/venturelyx" python3 scripts/test_cron_common.py

No test framework anywhere in this codebase; follows the same
live-verification style the Docker-worker test scripts use, against a
disposable job_name so it never touches a real cron's row.
"""
from __future__ import annotations

import os
import sys

import psycopg
from psycopg.rows import dict_row

from cron_common import record_attempt

passed = 0
failed = 0


def check(name: str, ok: bool, detail: str = "") -> None:
    global passed, failed
    if ok:
        passed += 1
        print(f"  ok   {name}")
    else:
        failed += 1
        print(f"  FAIL {name}" + (f" — {detail}" if detail else ""))


def row(conn, job_name: str):
    with conn.cursor() as cur:
        cur.execute("SELECT * FROM cron_health WHERE job_name = %s", (job_name,))
        return cur.fetchone()


def main() -> int:
    print("cron_common.record_attempt verification\n")

    dsn = os.environ.get("DB_DSN")
    if not dsn:
        print("FATAL: DB_DSN not set", file=sys.stderr)
        return 1

    conn = psycopg.connect(dsn, row_factory=dict_row, autocommit=True)
    job_name = "test.vx_cron_common_proof"
    try:
        record_attempt(conn, job_name, success=True)
        r1 = row(conn, job_name)
        check("a successful attempt sets both last_attempt_at and last_success_at", r1["last_attempt_at"] is not None and r1["last_success_at"] is not None)
        check("a successful attempt clears last_error", r1["last_error"] is None)

        record_attempt(conn, job_name, success=False, error="boom")
        r2 = row(conn, job_name)
        check("a failed attempt still advances last_attempt_at", r2["last_attempt_at"] >= r1["last_attempt_at"])
        check("a failed attempt records the error", r2["last_error"] == "boom")
        check("a failed attempt does NOT advance last_success_at — the last real success stays the last real success",
              r2["last_success_at"] == r1["last_success_at"])

        record_attempt(conn, job_name, success=True)
        r3 = row(conn, job_name)
        check("a later success clears the error and advances last_success_at again", r3["last_error"] is None and r3["last_success_at"] > r1["last_success_at"])
    finally:
        with conn.cursor() as cur:
            cur.execute("DELETE FROM cron_health WHERE job_name = %s", (job_name,))
        conn.close()

    print(f"\n{passed} passed, {failed} failed.")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
