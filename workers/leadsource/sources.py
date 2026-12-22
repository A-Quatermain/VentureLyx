"""
Venturelyx :: LeadSource per-state filing source interface.

One normalized lead schema across every source (NormalizedFields below).
Each source's raw record — whatever that state's own data format looks
like — gets mapped by its own normalize() into this one shape, instead
of callers (the DB view, the owner-facing API) special-casing a state's
field names. Florida Sunbiz (sunbiz.py/parser.py) is the first
conforming source, refactored in behind this interface without changing
its output — run the existing LeadSource tests before and after any
change here to confirm that.

fetch() returns None (not []) specifically to mean "nothing to report
yet" (Sunbiz: that day's file hasn't posted) as distinct from "checked,
zero new records" ([]) — ingest.py's early-exit for a missing Sunbiz
file depends on that distinction and is deliberately kept Sunbiz-specific
(both FL files come from the same provider/day) rather than generalized
into a cross-source rule before a second real source exists to
generalize against.
"""
from __future__ import annotations

import logging
from abc import ABC, abstractmethod
from datetime import date
from typing import TypedDict

import httpx
import parser as fl_parser
import sunbiz as fl_sunbiz
import zips as fl_zips

log = logging.getLogger("vx.leadsource.sources")


class NormalizedFields(TypedDict, total=False):
    business_name: str
    raw_entity_type: str | None
    status: str | None  # 'active' | 'inactive' | 'unknown'
    address1: str | None
    city: str | None
    county: str | None  # populated only when the source's own data carries it natively
    zip: str | None
    file_date: str | None  # ISO YYYY-MM-DD
    agent_name: str | None
    agent_type: str | None


class LeadFilingSource(ABC):
    """One conforming data source feeding leadsource_raw_records. `key`
    becomes the `source` column's value — stable forever once anything
    has been ingested under it, same discipline job_queue's own `kind`
    column already follows."""

    key: str
    state: str  # 2-letter
    label: str
    geo_granularity: str  # 'county' | 'city' — which field the owner UI/settings use for this source

    @abstractmethod
    def key_field(self) -> str:
        """The raw record dict key that uniquely identifies a record within this source."""

    @abstractmethod
    def fetch(self, since: date) -> list[dict] | None:
        """Raw records as plain dicts, stored verbatim in leadsource_raw_records.raw.
        None means nothing is available to check yet (see module header); [] means
        checked successfully and there was nothing new."""

    @abstractmethod
    def normalize(self, raw: dict) -> NormalizedFields:
        """Maps this source's own raw field names into the one canonical shape."""

    @abstractmethod
    def matches(self, raw: dict, settings: dict, file_date_ref: date) -> bool:
        """True if this raw record satisfies one org's per-state settings
        (counties/cities, filing_types, file_date_window_days, include_dba
        or this source's own equivalent gate)."""


class SunbizCorSource(LeadFilingSource):
    key = "fl_sunbiz_cor"
    state = "FL"
    label = "Florida — corporate/LLC filings (Sunbiz)"
    geo_granularity = "county"

    def key_field(self) -> str:
        return "corp_number"

    def fetch(self, since: date) -> list[dict] | None:
        data = fl_sunbiz.download_daily_file(fl_sunbiz.COR_DIR, "c", since)
        return None if data is None else fl_parser.parse_cor_lines(data)

    def normalize(self, raw: dict) -> NormalizedFields:
        fd = fl_parser.parse_file_date(raw.get("file_date", ""))
        return {
            "business_name": raw.get("corp_name", ""),
            "raw_entity_type": raw.get("filing_type"),
            "status": "active" if raw.get("status") == "A" else "inactive",
            "address1": raw.get("addr1"),
            "city": raw.get("city"),
            "county": None,
            "zip": raw.get("zip"),
            "file_date": fd.isoformat() if fd else None,
            "agent_name": raw.get("ra_name"),
            "agent_type": raw.get("ra_type"),
        }

    def matches(self, raw: dict, settings: dict, file_date_ref: date) -> bool:
        if raw.get("status") != "A":
            return False
        if raw.get("filing_type") not in settings.get("filing_types", []):
            return False
        fd = fl_parser.parse_file_date(raw.get("file_date", ""))
        if fd is None or (file_date_ref - fd).days > settings.get("file_date_window_days", 30):
            return False
        return fl_zips.zip_matches_counties(raw.get("zip", ""), settings.get("counties", []))


class SunbizFicSource(LeadFilingSource):
    key = "fl_sunbiz_fic"
    state = "FL"
    label = "Florida — fictitious name (DBA) filings (Sunbiz)"
    geo_granularity = "county"

    def key_field(self) -> str:
        return "doc_number"

    def fetch(self, since: date) -> list[dict] | None:
        data = fl_sunbiz.download_daily_file(fl_sunbiz.FIC_DIR, "f", since)
        return None if data is None else fl_parser.parse_fic_lines(data)

    def normalize(self, raw: dict) -> NormalizedFields:
        return {
            "business_name": raw.get("name", ""),
            "raw_entity_type": None,
            "status": "unknown",
            "address1": None,
            "city": None,
            "county": raw.get("county"),
            "zip": None,
            "file_date": None,
            "agent_name": None,
            "agent_type": None,
        }

    def matches(self, raw: dict, settings: dict, file_date_ref: date) -> bool:
        if not settings.get("include_dba"):
            return False
        county = (raw.get("county") or "").upper()
        if county == "MULTIPLE":
            return True
        return county in {c.upper() for c in settings.get("counties", [])}


class SocrataSource(LeadFilingSource):
    """One state's open-data Socrata dataset — new-business-filing leads
    via a plain HTTPS GET, no auth (every state wired in below confirmed
    that live). geo_granularity is 'county' only when the dataset itself
    carries a real county column (verified per-state, not assumed) —
    'city' otherwise, matched against the owner's configured city list
    instead. Field names below were read directly off a live sample row
    from each dataset (not taken from documentation or a secondary
    summary) — see db/migrations/063_leadsource_state_catalog_research.sql
    for the per-state terms-of-use and volume verification this source
    list is gated on. No entity-type filter: this app has no verified
    taxonomy of valid incorporation codes for any of these states (unlike
    FL's own DOMP/FLAL/FORP/FORL, confirmed against real Sunbiz data) —
    inventing one risks silently excluding real leads, so every active
    record in the configured geography is a candidate here."""

    geo_granularity = "county"

    def __init__(
        self, *, key: str, state: str, label: str, domain: str, dataset_id: str,
        date_field: str, key_field_name: str, name_field: str,
        status_field: str | None = None, active_values: set[str] | None = None,
        address_field: str | None = None, city_field: str | None = None,
        county_field: str | None = None, zip_field: str | None = None,
        entity_type_field: str | None = None,
        agent_name_field: str | None = None, agent_address_field: str | None = None,
        default_window_days: int = 30,
    ) -> None:
        self.key = key
        self.state = state
        self.label = label
        self.geo_granularity = "county" if county_field else "city"
        self._domain = domain
        self._dataset_id = dataset_id
        self._date_field = date_field
        self._key_field_name = key_field_name
        self._name_field = name_field
        self._status_field = status_field
        self._active_values = active_values
        self._address_field = address_field
        self._city_field = city_field
        self._county_field = county_field
        self._zip_field = zip_field
        self._entity_type_field = entity_type_field
        self._agent_name_field = agent_name_field
        self._agent_address_field = agent_address_field
        self.default_window_days = default_window_days

    def key_field(self) -> str:
        return self._key_field_name

    def fetch(self, since: date) -> list[dict] | None:
        url = f"https://{self._domain}/resource/{self._dataset_id}.json"
        params = {"$where": f"{self._date_field} >= '{since.isoformat()}'", "$limit": 50000}
        try:
            resp = httpx.get(url, params=params, timeout=30.0)
            resp.raise_for_status()
        except httpx.HTTPError as e:
            log.warning("socrata fetch failed for %s: %s", self.key, e)
            return None
        records = resp.json()
        # A handful of these datasets carry more than one row per filing
        # (PA: one row per associated officer/incorporator, same
        # filing_number repeated) — keep the first row per key so the
        # raw-table upsert never processes the same source_id twice in
        # one batch, which the DB would otherwise just silently resolve
        # by the usual ON CONFLICT last-write-wins anyway, but there is
        # no reason to rely on that for something this cheap to dedupe.
        seen: set[str] = set()
        deduped = []
        for rec in records:
            k = rec.get(self._key_field_name)
            if not k or k in seen:
                continue
            seen.add(k)
            deduped.append(rec)
        return deduped

    def _field_date(self, raw: dict) -> date | None:
        raw_date = raw.get(self._date_field)
        if not raw_date:
            return None
        try:
            return date.fromisoformat(raw_date[:10])
        except ValueError:
            return None

    def normalize(self, raw: dict) -> NormalizedFields:
        fd = self._field_date(raw)
        # No status_field configured means this dataset only ever
        # publishes already-active/current records by its own definition
        # (confirmed per-source — NY's "Active Corporations..." and PA's
        # "...Current by County" datasets, not an assumption), so every
        # row is active; it does NOT mean "we don't know."
        if self._status_field:
            status = raw.get(self._status_field)
            norm_status = "active" if (not self._active_values or status in self._active_values) else "inactive"
        else:
            norm_status = "active"
        return {
            "business_name": raw.get(self._name_field, ""),
            "raw_entity_type": raw.get(self._entity_type_field) if self._entity_type_field else None,
            "status": norm_status,
            "address1": raw.get(self._address_field) if self._address_field else None,
            "city": raw.get(self._city_field) if self._city_field else None,
            "county": raw.get(self._county_field) if self._county_field else None,
            "zip": raw.get(self._zip_field) if self._zip_field else None,
            "file_date": fd.isoformat() if fd else None,
            "agent_name": raw.get(self._agent_name_field) if self._agent_name_field else None,
            "agent_type": None,
        }

    def matches(self, raw: dict, settings: dict, file_date_ref: date) -> bool:
        if self._status_field and self._active_values is not None:
            if raw.get(self._status_field) not in self._active_values:
                return False
        fd = self._field_date(raw)
        window = settings.get("file_date_window_days") or self.default_window_days
        if fd is None or (file_date_ref - fd).days > window:
            return False
        if self.geo_granularity == "county":
            county = (raw.get(self._county_field) or "").upper()
            wanted = {c.upper() for c in settings.get("counties", [])}
            if not wanted:
                return False
            return county in wanted
        city = (raw.get(self._city_field) or "").upper()
        wanted_cities = {c.upper() for c in settings.get("cities", [])}
        if not wanted_cities:
            return False
        return city in wanted_cities


# Confirmed usable per 063_leadsource_state_catalog_research.sql: terms
# read directly (NY: full ToU text; CO/CT/PA: explicit Public Domain
# license field), real volume confirmed live. Oregon and Hawaii are
# deliberately NOT here — OR's own cadence claim contradicted itself on
# live inspection and its volume couldn't be cleanly confirmed; HI has no
# official bulk source at all. Both stay 'planned' in the state catalog.
COLORADO = SocrataSource(
    key="co_opendata", state="CO", label="Colorado — business entity filings",
    domain="data.colorado.gov", dataset_id="4ykn-tg5h",
    date_field="entityformdate", key_field_name="entityid", name_field="entityname",
    status_field="entitystatus", active_values={"Good Standing"},
    address_field="principaladdress1", city_field="principalcity", zip_field="principalzipcode",
    entity_type_field="entitytype", agent_name_field="agentorganizationname",
    default_window_days=30,
)

NEW_YORK = SocrataSource(
    key="ny_opendata", state="NY", label="New York — active corporation filings",
    domain="data.ny.gov", dataset_id="n9v6-gdp6",
    date_field="initial_dos_filing_date", key_field_name="dos_id", name_field="current_entity_name",
    address_field="dos_process_address_1", city_field="dos_process_city",
    county_field="county", zip_field="dos_process_zip",
    entity_type_field="entity_type", agent_name_field="dos_process_name",
    default_window_days=30,
)

CONNECTICUT = SocrataSource(
    key="ct_opendata", state="CT", label="Connecticut — business registry filings",
    domain="data.ct.gov", dataset_id="n7gp-d28j",
    date_field="date_registration", key_field_name="id", name_field="name",
    status_field="status", active_values={"Active"},
    address_field="billingstreet", city_field="billingcity", zip_field="billingpostalcode",
    entity_type_field="business_type",
    default_window_days=30,
)

PENNSYLVANIA = SocrataSource(
    key="pa_opendata", state="PA", label="Pennsylvania — registered business filings",
    domain="data.pa.gov", dataset_id="xvd7-5r2c",
    date_field="creationdate", key_field_name="filing_number", name_field="business_name",
    address_field="address_line1", city_field="city", county_field="shortcountyname", zip_field="zip",
    entity_type_field="typeofbusinessregistration",
    # Confirmed ~3-week publish lag (063's own research) — a 30-day window
    # like the others would miss nearly everything most days; widened so
    # a lagged-but-real lead still surfaces instead of being filtered out.
    default_window_days=60,
)

SOURCES: dict[str, LeadFilingSource] = {
    s.key: s for s in [
        SunbizCorSource(), SunbizFicSource(),
        COLORADO, NEW_YORK, CONNECTICUT, PENNSYLVANIA,
    ]
}
