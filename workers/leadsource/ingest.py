"""
Venturelyx :: LeadSource daily ingest.

Loops over the SOURCES registry (sources.py) rather than calling Sunbiz
directly — Florida's corporate + fictitious-name files are its first two
conforming sources today. The fictitious-name file is still downloaded
and upserted into the raw table unconditionally (so it's already there
the day an org later turns "include DBA" on), but only fanned out to an
org's own leadsource_leads when that org's settings actually ask for it
— each source's own matches() decides that per-org gate now, instead of
ingest.py special-casing Sunbiz's field names directly.

Every source is isolated: one that errors, or has nothing posted yet, never
stops the others from being ingested and fanned out. Errors are collected
and raised as IngestSourceErrors once all the work is done, so the job still
retries and the failure is still visible.
"""
from __future__ import annotations

import json
import logging
from datetime import date, timedelta

import db
import sunbiz
from sources import SOURCES

log = logging.getLogger("vx.leadsource.ingest")


def upsert_raw(raw_conn, source: str, records: list[dict], key_field: str) -> int:
    with raw_conn.transaction():
        cur = raw_conn.cursor()
        n = 0
        for rec in records:
            source_id = rec.get(key_field)
            if not source_id:
                continue
            cur.execute(
                """INSERT INTO leadsource_raw_records (source, source_id, raw, last_seen_at)
                   VALUES (%s, %s, %s, now())
                   ON CONFLICT (source, source_id) DO UPDATE SET raw = EXCLUDED.raw, last_seen_at = now()""",
                (source, source_id, json.dumps(rec)),
            )
            n += 1
    return n


def get_enabled_org_states(conn) -> list[dict]:
    """One row per (org, state) an org has actually configured — an org
    with LeadSource on but no leadsource_state_settings row at all (never
    migrated, never touched settings) still gets its historical FL
    default, same as get_enabled_orgs used to for every org unconditionally
    before per-state settings existed (064_leadsource_multi_state_settings.sql
    backfills this for every org that had it implicitly; this LEFT JOIN
    covers one enabled after that migration ran, before it)."""
    with db.staff_tx(conn) as cur:
        cur.execute(
            """SELECT o.id AS org_id, o.name AS org_name, s.state,
                      COALESCE(s.counties, ARRAY['BROWARD','PALM BEACH']) AS counties,
                      COALESCE(s.cities, '{}') AS cities,
                      COALESCE(s.filing_types, ARRAY['DOMP','FLAL','FORP','FORL']) AS filing_types,
                      COALESCE(s.file_date_window_days, 7) AS file_date_window_days,
                      COALESCE(s.include_dba, false) AS include_dba
                 FROM organizations o
            LEFT JOIN leadsource_state_settings s ON s.org_id = o.id
                WHERE o.modules->>'leadsource' = 'true' AND o.deleted_at IS NULL"""
        )
        rows = cur.fetchall()
    for row in rows:
        row["state"] = row["state"] or "FL"
    return rows


def fan_out(conn, org_id: str, source: str, records: list[dict], key_field: str) -> int:
    inserted = 0
    with db.tenant_tx(conn, org_id) as cur:
        for rec in records:
            source_id = rec.get(key_field)
            if not source_id:
                continue
            cur.execute(
                """INSERT INTO leadsource_leads (org_id, source, source_id)
                   VALUES (%s, %s, %s) ON CONFLICT (org_id, source, source_id) DO NOTHING
                   RETURNING id""",
                (org_id, source, source_id),
            )
            if cur.fetchone():
                inserted += 1
    return inserted


class IngestSourceErrors(Exception):
    """One or more sources failed; everything that did fetch is already saved."""

    def __init__(self, errors: dict[str, str], result: dict) -> None:
        self.errors = errors
        self.result = result
        super().__init__("; ".join(f"{k}: {v}" for k, v in errors.items()))


def run_ingest(conn, raw_conn, target_date: date | None = None) -> dict:
    target_date = target_date or sunbiz.most_recent_workday(date.today())
    log.info("leadsource ingest start, target_date=%s", target_date)

    fetched: dict[str, list[dict]] = {}
    upserted: dict[str, int] = {}
    no_file: list[str] = []
    errors: dict[str, str] = {}

    for key, source in SOURCES.items():
        # Sunbiz publishes one file per day, so it's asked for that literal
        # day; the Socrata states query a window — see SocrataSource.fetch.
        window = getattr(source, "default_window_days", 0)
        try:
            records = source.fetch(target_date - timedelta(days=window))
            if records is None:
                no_file.append(key)
                records = []
            upserted[key] = upsert_raw(raw_conn, key, records, source.key_field()) if records else 0
            # Only after the upsert: leads must never point at raw rows that
            # weren't saved.
            fetched[key] = records
        except Exception as e:
            log.exception("source %s failed; continuing with the others", key)
            errors[key] = f"{type(e).__name__}: {e}"

    per_org: dict[str, dict] = {}
    for row in get_enabled_org_states(conn):
        org_id, state, settings = str(row["org_id"]), row["state"], row
        org_result = per_org.setdefault(org_id, {"org_name": row["org_name"]})
        for key, source in SOURCES.items():
            if source.state != state:
                continue
            records = fetched.get(key, [])
            matched = [r for r in records if source.matches(r, settings, target_date)]
            inserted = fan_out(conn, org_id, key, matched, source.key_field())
            org_result[f"{key}_matched"] = len(matched)
            org_result[f"{key}_new_leads"] = inserted
        log.info("leadsource org=%s state=%s result=%s", row["org_name"], state, org_result)

    result = {
        "status": "partial" if errors else "ok", "target_date": str(target_date),
        "no_file": no_file,
        "fetched": {k: len(v) for k, v in fetched.items()},
        "upserted": upserted,
        "orgs": per_org,
    }
    if errors:
        raise IngestSourceErrors(errors, result)
    return result
