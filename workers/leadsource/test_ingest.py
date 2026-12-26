"""
Venturelyx :: LeadSource ingest source isolation — repeatable verification
script, same convention as test_db.py. Pure fakes: no database, no network.

    docker exec vx-leadsource-worker python test_ingest.py

Covers the 2026-12-22 outage: Florida's SFTP server started refusing
connections, and because FL was fetched first and unguarded, every other
state stopped too.
"""
from __future__ import annotations

import sys
from datetime import date

import ingest
import worker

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


class FakeSource:
    def __init__(self, state, records=None, error=None, window=None):
        self.state, self.records, self.error, self.since = state, records, error, None
        if window is not None:
            self.default_window_days = window

    def key_field(self):
        return "id"

    def fetch(self, since):
        self.since = since
        if self.error:
            raise self.error
        return self.records

    def matches(self, raw, settings, ref):
        return True


def run(sources, bad_upsert=None):
    saved, leads = {}, {}

    def upsert(_c, key, records, _kf):
        if key == bad_upsert:
            raise RuntimeError("upsert broke")
        saved[key] = len(records)
        return len(records)

    def fan_out(_c, _org, key, records, _kf):
        leads[key] = len(records)
        return len(records)

    ingest.SOURCES, ingest.upsert_raw, ingest.fan_out = sources, upsert, fan_out
    ingest.get_enabled_org_states = lambda _c: [
        {"org_id": "o1", "org_name": "Org", "state": s} for s in ("FL", "NY")]
    try:
        return ingest.run_ingest(None, None, date(2026, 12, 24)), None, saved, leads
    except ingest.IngestSourceErrors as e:
        return e.result, e, saved, leads


rec = [{"id": "1"}]

print("-- FL fails --")
result, err, saved, leads = run({"fl": FakeSource("FL", error=OSError("EOF during negotiation")), "ny": FakeSource("NY", rec, window=30)})
check("NY is still saved and fanned out", saved == {"ny": 1} and leads.get("ny") == 1, f"{saved} {leads}")
check("the failure is still raised, naming only FL", err is not None and list(err.errors) == ["fl"])
check("result is marked partial", result["status"] == "partial")

print("-- FL has no file (holiday) --")
result, err, saved, leads = run({"fl": FakeSource("FL", None), "ny": FakeSource("NY", rec, window=30)})
check("NY is still saved, and nothing is raised", saved == {"ny": 1} and err is None)
check("the missing file is reported", result["no_file"] == ["fl"])

print("-- another state fails --")
result, err, saved, leads = run({"fl": FakeSource("FL", rec), "ny": FakeSource("NY", error=OSError("503"), window=30)})
check("FL is unaffected and NY is reported", saved == {"fl": 1} and list(err.errors) == ["ny"])

print("-- a save fails --")
result, err, saved, leads = run({"fl": FakeSource("FL", rec), "ny": FakeSource("NY", rec, window=30)}, bad_upsert="fl")
check("no leads are created for records that weren't saved", not leads.get("fl") and leads.get("ny") == 1, str(leads))

print("-- all healthy --")
srcs = {"fl": FakeSource("FL", rec), "ny": FakeSource("NY", rec, window=30)}
result, err, saved, leads = run(srcs)
check("status ok, nothing raised", err is None and result["status"] == "ok")
check("FL is asked for the literal day, NY for its window",
      srcs["fl"].since == date(2026, 12, 24) and srcs["ny"].since == date(2026, 11, 24))

print("-- health reporting --")
calls = []
worker.db.record_cron_health = lambda _c, job, error, detail: calls.append((job, error, detail))
worker.report_ingest_health(None, {"target_date": "2026-12-24", "fetched": {"ny": 1}, "no_file": []}, "fl: boom")
check("a partial run records its error and what did work", calls == [("leadsource_ingest", "fl: boom", "2026-12-24: ny 1")], str(calls))

print(f"\n{passed} passed, {failed} failed.")
sys.exit(1 if failed else 0)
