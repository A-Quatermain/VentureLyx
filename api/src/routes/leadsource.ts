/**
 * Venturelyx :: LeadSource — Florida Sunbiz public-filing leads.
 *
 * Reads are gated here too, not just writes — same rule moduleGate()
 * (lib/moduleAccess.ts) now applies to every billable module.
 * requireLeadSourceEnabled() below is this file's own inline gate rather
 * than a shared preHandler, called explicitly at the top of each route.
 *
 * Every route reads from leadsource_lead_detail (040_leadsource.sql), a
 * security_invoker view — never leadsource_raw_records directly, which
 * would bypass the one column list this file is allowed to show (no
 * officer names/addresses, ever — see the view's own header).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { audit } from '../lib/auth.js';
import { HttpError, requireProvisioned } from '../plugins/context.js';
import { isModuleEnabled } from '../lib/moduleAccess.js';
import { guessBusinessType } from '../lib/businessTypeGuess.js';
import { assistSearchFilters } from '../lib/leadSourceSearchAssist.js';
import { zipsForCounties } from '../lib/flZipCounty.js';
import { encryptSecret, decryptSecret } from '../lib/auth.js';
import { testBraveKey } from '../lib/braveProviderKey.js';
import { buildDefaultFilters, orgServiceAreaStates } from '../lib/leadSourceDefaults.js';
import { getStateCatalog, getSupportedStates } from '../lib/leadSourceStateCatalog.js';

// One entry per key in workers/leadsource/sources.py's SOURCES registry —
// kept in sync by hand (the two run in separate processes/languages, no
// shared schema to generate this from). Used anywhere this file needs to
// validate or enumerate a source key, instead of hardcoding the original
// two Florida-only values in more than one place.
const SOURCE_KEYS = ['fl_sunbiz_cor', 'fl_sunbiz_fic', 'co_opendata', 'ny_opendata', 'ct_opendata', 'pa_opendata'] as const;

interface SourceMeta {
  state: string;
  nameField: string;
  countyField: string | null;
  cityField: string | null;
  zipField: string | null;
  statusField: string | null;
  activeValues: string[] | null;
  entityTypeField: string | null;
  dateField: string;
  dateFormat: 'fl_mmddyyyy' | 'iso';
}

// Mirrors workers/leadsource/sources.py's SOURCES registry field-by-field
// — kept in sync by hand like SOURCE_KEYS above (different language, no
// shared schema to generate this from). The raw->>'<field>' names here
// are each source's ORIGINAL field names (Sunbiz's fixed-width columns,
// or each state's own Socrata column names), because
// leadsource_raw_records stores that original record verbatim, never
// normalized (ingest.py's upsert_raw). Every field name below is a fixed
// constant this file controls, never user input — safe to interpolate
// into a raw->>'...' SQL fragment the way runFilters does below.
const SOURCE_META: Record<(typeof SOURCE_KEYS)[number], SourceMeta> = {
  fl_sunbiz_cor: {
    state: 'FL', nameField: 'corp_name', countyField: null, cityField: 'city', zipField: 'zip',
    statusField: 'status', activeValues: ['A'], entityTypeField: 'filing_type',
    dateField: 'file_date', dateFormat: 'fl_mmddyyyy',
  },
  fl_sunbiz_fic: {
    state: 'FL', nameField: 'name', countyField: 'county', cityField: null, zipField: null,
    statusField: null, activeValues: null, entityTypeField: null,
    dateField: 'file_date', dateFormat: 'fl_mmddyyyy',
  },
  co_opendata: {
    state: 'CO', nameField: 'entityname', countyField: null, cityField: 'principalcity', zipField: 'principalzipcode',
    statusField: 'entitystatus', activeValues: ['Good Standing'], entityTypeField: 'entitytype',
    dateField: 'entityformdate', dateFormat: 'iso',
  },
  ny_opendata: {
    state: 'NY', nameField: 'current_entity_name', countyField: 'county', cityField: 'dos_process_city', zipField: 'dos_process_zip',
    statusField: null, activeValues: null, entityTypeField: 'entity_type',
    dateField: 'initial_dos_filing_date', dateFormat: 'iso',
  },
  ct_opendata: {
    state: 'CT', nameField: 'name', countyField: null, cityField: 'billingcity', zipField: 'billingpostalcode',
    statusField: 'status', activeValues: ['Active'], entityTypeField: 'business_type',
    dateField: 'date_registration', dateFormat: 'iso',
  },
  pa_opendata: {
    state: 'PA', nameField: 'business_name', countyField: 'shortcountyname', cityField: 'city', zipField: 'zip',
    statusField: null, activeValues: null, entityTypeField: 'typeofbusinessregistration',
    dateField: 'creationdate', dateFormat: 'iso',
  },
};

async function requireLeadSourceEnabled(req: FastifyRequest): Promise<void> {
  const row = await req.db((q) =>
    q.one<{ modules: Record<string, boolean> | null }>(`SELECT modules FROM organizations WHERE id = $1`, [req.ctx.orgId]),
  );
  if (!isModuleEnabled(row?.modules, 'leadsource', false)) {
    throw new HttpError(403, 'LeadSource is turned off for this business. Ask your account team to turn it on.', 'module_disabled');
  }
}

function csvEscape(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const filtersInput = z.object({
  states: z.array(z.string().trim().toUpperCase().length(2)).max(10).default([]),
  counties: z.array(z.string().trim().max(40)).max(67).default([]),
  cities: z.array(z.string().trim().max(60)).max(80).default([]),
  zips: z.array(z.string().trim().max(10)).max(200).default([]),
  filing_types: z.array(z.string().trim().max(10)).max(20).default([]),
  file_date_window_days: z.number().int().min(1).max(365).default(30),
  name_keywords: z.array(z.string().trim().max(60)).max(20).default([]),
  include_dba: z.boolean().default(false),
});
export type Filters = z.infer<typeof filtersInput>;

interface RawRecordRow { source: string; source_id: string; raw: Record<string, unknown> }

// A search with no geographic scope at all would otherwise pull every
// row in leadsource_raw_records into this process — fine at the low
// thousands of rows this was first built against, not at the 680k+ the
// quarterly backfill (Phase 4) actually put there; a wide-open Node
// query at that size crashed the API process outright (confirmed live).
// Every realistic search has SOME geographic scope (an org searching its
// own service area), so this is a safety net, not the normal path.
const NO_GEO_SCOPE_ROW_CAP = 20_000;

type SourceKey = (typeof SOURCE_KEYS)[number];

/** FL's corporate file has no county/city column of its own — county
 *  intent becomes zips via the FL-specific zip table (flZipCounty.ts),
 *  exactly as in the original FL-only design: counties and explicit zips
 *  narrow each other (AND) when both resolve to something, since a
 *  single-state search giving both means "this county, specifically this
 *  zip within it." But a multi-state search shares one flat `counties`
 *  list across every selected state, so a county meant for NY/PA (not a
 *  real FL county) resolves to `[]` here — that must NOT also wipe out an
 *  explicit zip that was meant for FL. Only an unresolvable county list
 *  given with no explicit zips at all is treated as "FL matches nothing"
 *  (preserves the original "nonexistent county filters to zero" rule). */
function flGeoScope(filters: Filters): string[] | null {
  const countyZips = filters.counties.length > 0 ? zipsForCounties(filters.counties) : null;
  const explicitZips = filters.zips.length > 0 ? filters.zips.map((z) => z.slice(0, 5)) : null;
  if (countyZips && countyZips.length > 0 && explicitZips) return countyZips.filter((z) => explicitZips.includes(z));
  if (explicitZips) return explicitZips;
  return countyZips;
}

/** For every other source: OR together whichever of county/city/zip this
 *  source actually has a raw column for AND the filter set gave a
 *  non-empty list for. A multi-state search shares one flat
 *  counties/cities/zips list across every selected state — OR, not AND,
 *  is what makes that mean what it looks like it means ("Kings County,
 *  Denver, Hartford, or 33401, across all these states"), instead of a
 *  county given for one state silently overriding (AND-ing away) a city
 *  or zip that was actually meant for a different one. Returns null when
 *  none of the three lists applies to this source at all. */
function nonFlGeoClause(
  meta: SourceMeta, filters: Filters, startIdx: number,
): { sql: string; params: unknown[]; nextIdx: number } | null {
  const parts: string[] = [];
  const params: unknown[] = [];
  let i = startIdx;
  if (meta.countyField && filters.counties.length > 0) {
    parts.push(`upper(raw->>'${meta.countyField}') = ANY($${i}::text[])`);
    params.push(filters.counties.map((c) => c.toUpperCase()));
    i++;
  }
  if (meta.cityField && filters.cities.length > 0) {
    parts.push(`upper(raw->>'${meta.cityField}') = ANY($${i}::text[])`);
    params.push(filters.cities.map((c) => c.toUpperCase()));
    i++;
  }
  if (meta.zipField && filters.zips.length > 0) {
    parts.push(`substr(raw->>'${meta.zipField}', 1, 5) = ANY($${i}::text[])`);
    params.push(filters.zips.map((z) => z.slice(0, 5)));
    i++;
  }
  if (parts.length === 0) return null;
  return { sql: `(${parts.join(' OR ')})`, params, nextIdx: i };
}

function parseSourceDate(meta: SourceMeta, raw: Record<string, unknown>): Date | null {
  const v = raw[meta.dateField];
  if (typeof v !== 'string' || !v) return null;
  if (meta.dateFormat === 'fl_mmddyyyy') {
    if (v.length !== 8) return null;
    const mm = Number(v.slice(0, 2)), dd = Number(v.slice(2, 4)), yyyy = Number(v.slice(4, 8));
    const d = new Date(yyyy, mm - 1, dd);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  // Socrata timestamps look like '2024-01-15T00:00:00.000' — the date
  // portion is always the first 10 characters regardless of state.
  const d = new Date(v.slice(0, 10));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Runs a filter set against leadsource_raw_records — the app role only
 *  has SELECT on this table by design (040_leadsource.sql). One query
 *  per active source (filters.states, defaulting to FL for a filter set
 *  saved before multi-state existed): status, entity-type (FL only — no
 *  verified taxonomy exists for any other state's codes, same stance as
 *  sources.py's SocrataSource), and geography are pushed down into SQL;
 *  file_date recency and name-keyword matching happen in application
 *  code, against whatever small candidate set SQL already narrowed to.
 *  Florida's fictitious-name (DBA) file is handled separately, exactly
 *  as before include_dba existed for any other state — it has its own
 *  "county = MULTIPLE always matches" rule and no date-window check, and
 *  no other state's source has an equivalent file to search at all. */
export async function runFilters(q: import('../lib/db.js').Querier, filters: Filters) {
  const wantedStates = new Set((filters.states.length > 0 ? filters.states : ['FL']).map((s) => s.toUpperCase()));
  const today = new Date();
  const keywords = filters.name_keywords.map((k) => k.toUpperCase());

  const candidates: Array<{ row: RawRecordRow; meta: SourceMeta }> = [];

  for (const key of Object.keys(SOURCE_META) as SourceKey[]) {
    if (key === 'fl_sunbiz_fic') continue; // handled separately below
    const meta = SOURCE_META[key];
    if (!wantedStates.has(meta.state)) continue;

    const whereClauses = [`source = $1`];
    const params: unknown[] = [key];
    let i = 2;
    if (meta.statusField && meta.activeValues) {
      whereClauses.push(`raw->>'${meta.statusField}' = ANY($${i}::text[])`);
      params.push(meta.activeValues);
      i++;
    }
    if (key === 'fl_sunbiz_cor' && filters.filing_types.length > 0) {
      whereClauses.push(`raw->>'${meta.entityTypeField}' = ANY($${i}::text[])`);
      params.push(filters.filing_types.map((t) => t.toUpperCase()));
      i++;
    }

    let hasScope = false;
    if (key === 'fl_sunbiz_cor') {
      const zips = flGeoScope(filters);
      if (zips && zips.length === 0) continue; // scope given, resolved to nothing matchable
      if (zips) {
        whereClauses.push(`substr(raw->>'${meta.zipField}', 1, 5) = ANY($${i}::text[])`);
        params.push(zips);
        i++;
        hasScope = true;
      }
    } else {
      const geo = nonFlGeoClause(meta, filters, i);
      if (geo) {
        whereClauses.push(geo.sql);
        params.push(...geo.params);
        i = geo.nextIdx;
        hasScope = true;
      }
    }
    const cap = hasScope ? 20_000 : NO_GEO_SCOPE_ROW_CAP;
    params.push(cap);

    const rows = await q.rows<RawRecordRow>(
      `SELECT source, source_id, raw FROM leadsource_raw_records WHERE ${whereClauses.join(' AND ')} LIMIT $${i}`,
      params,
    );
    for (const row of rows) candidates.push({ row, meta });
  }

  const matched = candidates.filter(({ row, meta }) => {
    const fd = parseSourceDate(meta, row.raw);
    if (fd) {
      const ageDays = Math.round((today.getTime() - fd.getTime()) / 86_400_000);
      if (ageDays > filters.file_date_window_days) return false;
    }
    if (keywords.length > 0) {
      const name = ((row.raw[meta.nameField] as string) || '').toUpperCase();
      if (!keywords.some((k) => name.includes(k))) return false;
    }
    return true;
  });

  let matchedFic: Array<{ row: RawRecordRow; meta: SourceMeta }> = [];
  if (filters.include_dba && wantedStates.has('FL')) {
    const meta = SOURCE_META.fl_sunbiz_fic;
    const ficRows = await q.rows<RawRecordRow>(
      `SELECT source, source_id, raw FROM leadsource_raw_records WHERE source = 'fl_sunbiz_fic'`,
    );
    const wantedCounties = new Set(filters.counties.map((c) => c.toUpperCase()));
    matchedFic = ficRows
      .filter((row) => {
        const county = ((row.raw.county as string) || '').toUpperCase();
        if (filters.counties.length > 0 && county !== 'MULTIPLE' && !wantedCounties.has(county)) return false;
        if (keywords.length > 0) {
          const name = ((row.raw.name as string) || '').toUpperCase();
          if (!keywords.some((k) => name.includes(k))) return false;
        }
        return true;
      })
      .map((row) => ({ row, meta }));
  }

  return [...matched, ...matchedFic].slice(0, 500).map(({ row, meta }) => ({
    source: row.source,
    source_id: row.source_id,
    state: meta.state,
    business_name: (row.raw[meta.nameField] as string) ?? null,
    business_type: meta.entityTypeField ? (row.raw[meta.entityTypeField] as string) ?? null : null,
    principal_city: meta.cityField ? (row.raw[meta.cityField] as string) ?? null : null,
    principal_zip: meta.zipField ? (row.raw[meta.zipField] as string) ?? null : null,
    county: meta.countyField ? (row.raw[meta.countyField] as string) ?? null : null,
    file_date: (row.raw[meta.dateField] as string) ?? null,
    ...guessBusinessType(row.raw[meta.nameField] as string),
  }));
}

// Per-state now (leadsource_state_settings, 064_leadsource_multi_state_settings.sql)
// — an org can enable any number of states, each with its own region
// filter. counties is for county-granularity states (FL, NY, PA — a real
// county field, confirmed per source); cities is for the city-only ones
// (CO, CT — confirmed to have no county field at all). filing_types/
// include_dba are FL-Sunbiz-specific (DOMP/FLAL/FORP/FORL codes; the
// separate fictitious-name file) — harmless, unused defaults for every
// other state's source.
const stateSettingsInput = z.object({
  counties: z.array(z.string().trim().min(1).max(40)).max(80).default([]),
  cities: z.array(z.string().trim().min(1).max(60)).max(80).default([]),
  filing_types: z.array(z.string().trim().min(1).max(10)).max(20).default([]),
  file_date_window_days: z.number().int().min(1).max(365),
  include_dba: z.boolean().default(false),
});

export default async function leadSourceRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireProvisioned);

  app.get('/leadsource/settings', async (req) => {
    req.requireRole('viewer');
    await requireLeadSourceEnabled(req);
    return req.db(async (q) => {
      const rows = await q.rows(
        `SELECT state, counties, cities, filing_types, file_date_window_days, include_dba, updated_at
           FROM leadsource_state_settings WHERE org_id = app.current_org() ORDER BY state`,
      );
      // Defaults mirror 040_leadsource.sql's original column defaults —
      // an org that's never saved settings yet (and predates
      // 064's backfill, or was granted the module after it ran) still
      // gets a sane FL starting point to edit, not a blank form.
      return {
        states: rows.length > 0 ? rows : [{
          state: 'FL', counties: ['BROWARD', 'PALM BEACH'], cities: [],
          filing_types: ['DOMP', 'FLAL', 'FORP', 'FORL'],
          file_date_window_days: 7, include_dba: false, updated_at: null,
        }],
      };
    });
  });

  app.put('/leadsource/settings/:state', async (req) => {
    req.requireRole('owner');
    const sess = req.requireAuth();
    await requireLeadSourceEnabled(req);
    const state = (req.params as { state: string }).state.toUpperCase();
    if (!/^[A-Z]{2}$/.test(state)) {
      throw new HttpError(400, 'state must be a 2-letter code', 'invalid_state');
    }
    const body = stateSettingsInput.parse(req.body);

    return req.db(async (q) => {
      // Never silently accept a state with no live source behind it —
      // same "never claim a state that isn't live" rule the public page
      // and the owner's own state picker follow, enforced here too in
      // case either is ever bypassed.
      const supported = await getSupportedStates(q);
      if (!supported.has(state)) {
        throw new HttpError(409, `LeadSource isn't live in ${state} yet.`, 'state_not_available');
      }
      const row = await q.one(
        `INSERT INTO leadsource_state_settings (org_id, state, counties, cities, filing_types, file_date_window_days, include_dba, updated_by)
         VALUES (app.current_org(), $1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (org_id, state) DO UPDATE SET
           counties = EXCLUDED.counties, cities = EXCLUDED.cities, filing_types = EXCLUDED.filing_types,
           file_date_window_days = EXCLUDED.file_date_window_days, include_dba = EXCLUDED.include_dba,
           updated_at = now(), updated_by = EXCLUDED.updated_by
         RETURNING state, counties, cities, filing_types, file_date_window_days, include_dba, updated_at`,
        [state, body.counties.map((c) => c.toUpperCase()), body.cities.map((c) => c.toUpperCase()),
          body.filing_types.map((t) => t.toUpperCase()), body.file_date_window_days, body.include_dba, sess.user_id],
      );
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'leadsource.settings.update', ip: req.ip,
        diff: { state, ...body },
      });
      return row;
    });
  });

  app.delete('/leadsource/settings/:state', async (req) => {
    req.requireRole('owner');
    const sess = req.requireAuth();
    await requireLeadSourceEnabled(req);
    const state = (req.params as { state: string }).state.toUpperCase();

    return req.db(async (q) => {
      await q.exec(`DELETE FROM leadsource_state_settings WHERE org_id = app.current_org() AND state = $1`, [state]);
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'leadsource.settings.remove_state', ip: req.ip, diff: { state },
      });
      return { removed: state };
    });
  });

  const leadsQuery = z.object({
    enrichment_status: z.enum(['new', 'enriching', 'enriched', 'skipped']).optional(),
    source: z.enum(SOURCE_KEYS).optional(),
    page: z.coerce.number().int().min(1).default(1),
    page_size: z.coerce.number().int().min(1).max(100).default(50),
  });

  // Real server-side pagination — a flat LIMIT 1000 with no offset used
  // to silently truncate anything past the first 1000 leads, with no way
  // for the owner to see more and no indication more existed. Backed by
  // (org_id, first_seen_at DESC) — 045_leadsource_leads_pagination.sql,
  // added once an unrelated bug (now fixed — see quarterly.py's own
  // header) put 678k+ leads in a single org and made the missing index
  // actually matter.
  //
  // Paginates leadsource_leads FIRST, in its own CTE, and joins the view
  // only for the <=page_size rows that survive — not the other way
  // around. Confirmed live at 679,574 real leads in one org: querying
  // the view directly (filter+order+limit applied AFTER the join to
  // leadsource_raw_records) made Postgres's planner sort the entire
  // joined result before taking the first page, ignoring the new index
  // completely — 15+ seconds for page 1. This CTE shape lets the planner
  // use the index to get the right 50 lead ids first (confirmed via
  // EXPLAIN ANALYZE: ~11ms for page 1, ~35ms for page 500), then do 50
  // cheap primary-key lookups into leadsource_raw_records for the join.
  // The count is against leadsource_leads alone, with no join at all —
  // both filter columns (enrichment_status, source) already live there.
  app.get('/leadsource/leads', async (req) => {
    req.requireRole('viewer');
    await requireLeadSourceEnabled(req);
    const { enrichment_status, source, page, page_size } = leadsQuery.parse(req.query);

    return req.db(async (q) => {
      const [rows, countRow] = await Promise.all([
        q.rows<{ business_name: string | null; [k: string]: unknown }>(
          `WITH page AS (
             SELECT id, first_seen_at FROM leadsource_leads
              WHERE org_id = app.current_org()
                AND ($1::text IS NULL OR enrichment_status = $1)
                AND ($2::text IS NULL OR source = $2)
              ORDER BY first_seen_at DESC
              LIMIT $3 OFFSET $4
           )
           SELECT d.id, d.source, d.source_id, d.enrichment_status, d.business_name, d.business_type,
                  d.principal_address, d.principal_city, d.principal_state, d.principal_zip,
                  d.file_date, d.registered_agent_name, d.registered_agent_type, d.phone, d.email,
                  d.first_seen_at, d.last_seen_at
             FROM leadsource_lead_detail d JOIN page ON page.id = d.id
            ORDER BY page.first_seen_at DESC`,
          [enrichment_status ?? null, source ?? null, page_size, (page - 1) * page_size],
        ),
        q.one<{ total: number }>(
          `SELECT count(*)::int AS total FROM leadsource_leads
            WHERE org_id = app.current_org()
              AND ($1::text IS NULL OR enrichment_status = $1)
              AND ($2::text IS NULL OR source = $2)`,
          [enrichment_status ?? null, source ?? null],
        ),
      ]);
      // business_type (above) is the real recorded legal filing type —
      // this is a SEPARATE, genuinely guessed field, always labeled as such.
      return {
        items: rows.map((r) => ({ ...r, ...guessBusinessType(r.business_name) })),
        total: countRow?.total ?? 0,
        page, page_size,
      };
    });
  });

  app.patch('/leadsource/leads/:id', async (req) => {
    req.requireRole('manager');
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { enrichment_status } = z.object({ enrichment_status: z.enum(['new', 'enriching', 'enriched', 'skipped']) }).parse(req.body);
    await requireLeadSourceEnabled(req);

    return req.db(async (q) => {
      const updated = await q.one<{ id: string }>(
        `UPDATE leadsource_leads SET enrichment_status = $2 WHERE id = $1 RETURNING id`,
        [id, enrichment_status],
      );
      if (!updated) throw new HttpError(404, 'Lead not found', 'not_found');
      return { ok: true };
    });
  });

  // Owner-only, audited — this is the one place officer data could
  // theoretically leak if the view's own column list were ever widened by
  // mistake, so the export path gets the strictest role of anything in
  // this file, on top of the view already never projecting it.
  app.get('/leadsource/leads/export.csv', async (req, reply) => {
    req.requireRole('owner');
    const sess = req.requireAuth();
    await requireLeadSourceEnabled(req);

    const rows = await req.db(async (q) => {
      await audit(q, { orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'leadsource.leads.export', ip: req.ip });
      return q.rows<{
        business_name: string | null; principal_address: string | null; principal_city: string | null;
        principal_state: string | null; principal_zip: string | null; phone: string | null;
        email: string | null; business_type: string | null;
      }>(
        `SELECT business_name, principal_address, principal_city, principal_state, principal_zip,
                phone, email, business_type
           FROM leadsource_lead_detail ORDER BY first_seen_at DESC`,
      );
    });

    // The original 5 fields, plus one more: business_type_guess_(guessed)
    // — a separate, genuinely-guessed industry field (from the name, not
    // the recorded filing type), labeled as guessed right in the column
    // header itself so it can't be read as fact in a spreadsheet with no
    // other context.
    const header = ['business_name', 'principal_address', 'phone', 'email', 'business_type', 'business_type_guess_(guessed)'];
    const lines = [header.join(',')];
    for (const r of rows) {
      const combinedAddress = [r.principal_address, r.principal_city, [r.principal_state, r.principal_zip].filter(Boolean).join(' ')]
        .filter(Boolean).join(', ');
      const guess = guessBusinessType(r.business_name).business_type_guess;
      lines.push([
        csvEscape(r.business_name), csvEscape(combinedAddress), csvEscape(r.phone), csvEscape(r.email),
        csvEscape(r.business_type), csvEscape(guess),
      ].join(','));
    }

    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="leadsource-${new Date().toISOString().slice(0, 10)}.csv"`);
    return lines.join('\n');
  });

  // --- Self-serve saved search (Phase 2.5) --------------------------------

  app.get('/leadsource/saved-searches', async (req) => {
    req.requireRole('viewer');
    await requireLeadSourceEnabled(req);
    return req.db(async (q) => {
      const existing = await q.rows(
        `SELECT id, name, states, counties, cities, zips, filing_types, file_date_window_days,
                name_keywords, include_dba, created_at, updated_at
           FROM leadsource_saved_searches WHERE org_id = app.current_org() ORDER BY created_at DESC`,
      );
      // First time this org looks at Search since turning LeadSource on
      // (no saved search exists yet): pre-fill one from its own service
      // area rather than showing a blank slate. Lazy, not hooked to
      // whichever admin action flipped the module flag, so it works no
      // matter how the module got turned on.
      if (existing.length === 0) {
        const defaults = await buildDefaultFilters(q, req.ctx.orgId!);
        if (defaults) {
          const created = await q.one(
            `INSERT INTO leadsource_saved_searches (org_id, name, states, counties, cities, zips, filing_types, file_date_window_days, name_keywords, include_dba)
             VALUES (app.current_org(), 'Your service area', $1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING id, name, states, counties, cities, zips, filing_types, file_date_window_days, name_keywords, include_dba, created_at, updated_at`,
            [defaults.states, defaults.counties, defaults.cities, defaults.zips, defaults.filing_types,
              defaults.file_date_window_days, defaults.name_keywords, defaults.include_dba],
          );
          return created ? [created] : existing;
        }
      }
      return existing;
    });
  });

  // Separate from the search UI itself: lets the Search tab decide, before
  // rendering anything, whether to show the normal search experience or
  // "LeadSource isn't in your state yet" with the real state catalog —
  // never an empty list with no explanation.
  app.get('/leadsource/state-support', async (req) => {
    req.requireRole('viewer');
    await requireLeadSourceEnabled(req);
    return req.db(async (q) => {
      const [states, supportedStates, catalog] = await Promise.all([
        orgServiceAreaStates(q, req.ctx.orgId!),
        getSupportedStates(q),
        getStateCatalog(q),
      ]);
      const supported = states.some((s) => supportedStates.has(s));
      return { org_in_supported_state: supported, org_states: states, catalog };
    });
  });

  app.post('/leadsource/saved-searches', async (req) => {
    req.requireRole('manager');
    const sess = req.requireAuth();
    await requireLeadSourceEnabled(req);
    const body = z.object({ name: z.string().trim().min(1).max(100) }).and(filtersInput).parse(req.body);

    return req.db(async (q) => {
      const row = await q.one(
        `INSERT INTO leadsource_saved_searches
           (org_id, name, states, counties, cities, zips, filing_types, file_date_window_days, name_keywords, include_dba, created_by)
         VALUES (app.current_org(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id, name, states, counties, cities, zips, filing_types, file_date_window_days, name_keywords, include_dba, created_at`,
        [body.name, body.states, body.counties.map((c) => c.toUpperCase()), body.cities.map((c) => c.toUpperCase()), body.zips,
          body.filing_types.map((t) => t.toUpperCase()), body.file_date_window_days, body.name_keywords, body.include_dba, sess.user_id],
      );
      await audit(q, { orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'leadsource.saved_search.create', ip: req.ip, diff: body });
      return row;
    });
  });

  app.patch('/leadsource/saved-searches/:id', async (req) => {
    req.requireRole('manager');
    const sess = req.requireAuth();
    await requireLeadSourceEnabled(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z.object({ name: z.string().trim().min(1).max(100) }).and(filtersInput).parse(req.body);

    return req.db(async (q) => {
      const row = await q.one<{ id: string }>(
        `UPDATE leadsource_saved_searches SET
           name = $2, states = $3, counties = $4, cities = $5, zips = $6, filing_types = $7,
           file_date_window_days = $8, name_keywords = $9, include_dba = $10, updated_at = now()
         WHERE id = $1 RETURNING id`,
        [id, body.name, body.states, body.counties.map((c) => c.toUpperCase()), body.cities.map((c) => c.toUpperCase()), body.zips,
          body.filing_types.map((t) => t.toUpperCase()), body.file_date_window_days, body.name_keywords, body.include_dba],
      );
      if (!row) throw new HttpError(404, 'Saved search not found', 'not_found');
      await audit(q, { orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'leadsource.saved_search.update', ip: req.ip, diff: body });
      return row;
    });
  });

  app.delete('/leadsource/saved-searches/:id', async (req) => {
    req.requireRole('manager');
    const sess = req.requireAuth();
    await requireLeadSourceEnabled(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);

    return req.db(async (q) => {
      await q.exec(`DELETE FROM leadsource_saved_searches WHERE id = $1`, [id]);
      await audit(q, { orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'leadsource.saved_search.delete', ip: req.ip });
      return { ok: true };
    });
  });

  // Ad-hoc preview — takes a filter object directly, not tied to a saved
  // search id. This is what the AI-assist chip editor calls to show
  // results for the CURRENT (possibly just-edited, possibly never-saved)
  // chips, before the owner decides whether to save them as a search.
  app.post('/leadsource/search/preview', async (req) => {
    req.requireRole('viewer');
    await requireLeadSourceEnabled(req);
    const filters = filtersInput.parse(req.body);
    return req.db((q) => runFilters(q, filters));
  });

  app.post('/leadsource/saved-searches/:id/run', async (req) => {
    req.requireRole('viewer');
    await requireLeadSourceEnabled(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);

    return req.db(async (q) => {
      const search = await q.one<Filters & { id: string }>(
        `SELECT states, counties, cities, zips, filing_types, file_date_window_days, name_keywords, include_dba
           FROM leadsource_saved_searches WHERE id = $1 AND org_id = app.current_org()`,
        [id],
      );
      if (!search) throw new HttpError(404, 'Saved search not found', 'not_found');
      return runFilters(q, search);
    });
  });

  // Plain English -> filter chips. Returns the parsed filters only — never
  // runs a search itself, never shown to the owner as anything but
  // editable chips they still have to explicitly run (see
  // leadSourceSearchAssist.ts's own header).
  app.post('/leadsource/search/assist', async (req) => {
    req.requireRole('viewer');
    await requireLeadSourceEnabled(req);
    const { request } = z.object({ request: z.string().trim().min(1).max(500) }).parse(req.body);

    const filters = await req.db((q) => assistSearchFilters(q, req.ctx.orgId!, request));
    if (!filters) {
      // Assist failed or the usage cap was hit — hand back defaults for
      // the owner to edit by hand rather than erroring over an assist.
      return {
        states: [], counties: [], cities: [], zips: [], filing_types: ['DOMP', 'FLAL', 'FORP', 'FORL'],
        file_date_window_days: 30, name_keywords: [], include_dba: false, assist_failed: true,
      };
    }
    return { ...filters, assist_failed: false };
  });

  // Add specific search-result rows (by source + source_id) to this org's
  // tracked leads — the explicit second click after previewing a search,
  // same dedupe-by-(org,source,source_id) as the daily auto-ingest fan-out.
  app.post('/leadsource/leads/import', async (req) => {
    req.requireRole('manager');
    const sess = req.requireAuth();
    await requireLeadSourceEnabled(req);
    const { items } = z.object({
      items: z.array(z.object({ source: z.enum(SOURCE_KEYS), source_id: z.string().min(1) })).min(1).max(500),
    }).parse(req.body);

    return req.db(async (q) => {
      let imported = 0;
      for (const item of items) {
        imported += await q.exec(
          `INSERT INTO leadsource_leads (org_id, source, source_id) VALUES (app.current_org(), $1, $2)
           ON CONFLICT (org_id, source, source_id) DO NOTHING`,
          [item.source, item.source_id],
        );
      }
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'leadsource.leads.import', ip: req.ip,
        diff: { requested: items.length, imported },
      });
      return { requested: items.length, imported };
    });
  });

  // --- Bring-your-own Brave Search key (Phase 3) --------------------------
  // Owner-only throughout, per the v2 design — this is a billing-relevant
  // credential (Brave charges the org directly) and a search-cost control
  // (monthly_search_cap), not an operational setting a manager should
  // change on their own. Never returns the plaintext key — same discipline
  // settings.ts's AI bring-your-own-key routes already established.

  app.get('/leadsource/provider-key', async (req) => {
    req.requireRole('owner');
    await requireLeadSourceEnabled(req);
    return req.db((q) =>
      q.one(
        `SELECT key_last4, status, monthly_search_cap, searches_this_month, searches_month_reset_at,
                last_tested_at, last_error, created_at
           FROM leadsource_provider_keys
          WHERE org_id = app.current_org() AND provider = 'brave' AND revoked_at IS NULL`,
      ),
    );
  });

  app.put('/leadsource/provider-key', async (req) => {
    req.requireRole('owner');
    const sess = req.requireAuth();
    await requireLeadSourceEnabled(req);
    const { key, monthly_search_cap } = z.object({
      key: z.string().trim().min(20).max(300),
      monthly_search_cap: z.number().int().min(1).max(100_000).default(500),
    }).parse(req.body);

    const { enc, iv, tag } = encryptSecret(key);
    const last4 = key.slice(-4);

    return req.db(async (q) => {
      await q.exec(
        `INSERT INTO leadsource_provider_keys
           (org_id, provider, key_enc, key_iv, key_tag, key_last4, monthly_search_cap, created_by)
         VALUES (app.current_org(), 'brave', $1, $2, $3, $4, $5, $6)
         ON CONFLICT (org_id, provider) WHERE revoked_at IS NULL DO UPDATE SET
           key_enc = $1, key_iv = $2, key_tag = $3, key_last4 = $4, monthly_search_cap = $5,
           status = 'untested', last_tested_at = NULL, last_error = NULL, created_by = $6, created_at = now()`,
        [enc, iv, tag, last4, monthly_search_cap, sess.user_id],
      );
      await audit(q, { orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'leadsource.provider_key.save', ip: req.ip, diff: { key_last4: last4, monthly_search_cap } });
      return { ok: true };
    });
  });

  app.post('/leadsource/provider-key/test', async (req) => {
    req.requireRole('owner');
    const sess = req.requireAuth();
    await requireLeadSourceEnabled(req);

    const row = await req.db((q) =>
      q.one<{ key_enc: Buffer; key_iv: Buffer; key_tag: Buffer }>(
        `SELECT key_enc, key_iv, key_tag FROM leadsource_provider_keys
          WHERE org_id = app.current_org() AND provider = 'brave' AND revoked_at IS NULL`,
      ),
    );
    if (!row) throw new HttpError(404, 'No Brave key saved yet', 'not_found');

    const plain = decryptSecret(row.key_enc, row.key_iv, row.key_tag);
    const { result, detail } = await testBraveKey(plain);

    return req.db(async (q) => {
      await q.exec(
        `UPDATE leadsource_provider_keys SET status = $1, last_tested_at = now(), last_error = $2
          WHERE org_id = app.current_org() AND provider = 'brave' AND revoked_at IS NULL`,
        [result, detail],
      );
      await audit(q, { orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'leadsource.provider_key.test', ip: req.ip, diff: { result } });
      return { result, detail };
    });
  });

  app.delete('/leadsource/provider-key', async (req) => {
    req.requireRole('owner');
    const sess = req.requireAuth();
    await requireLeadSourceEnabled(req);

    return req.db(async (q) => {
      const row = await q.one<{ id: string }>(
        `UPDATE leadsource_provider_keys SET revoked_at = now()
          WHERE org_id = app.current_org() AND provider = 'brave' AND revoked_at IS NULL
        RETURNING id`,
      );
      if (!row) throw new HttpError(404, 'No Brave key saved yet', 'not_found');
      await audit(q, { orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'leadsource.provider_key.remove', ip: req.ip });
      return { ok: true };
    });
  });

  // Nationwide paid-provider slot (item 3/4 of the expansion brief): no
  // vendor is picked yet, so there's nothing to actually call — this is
  // the scaffolding (platform-wide access flag + org BYO key, same
  // encrypted-at-rest shape as the Brave key above) that a real
  // LeadFilingSource implementation drops into once one is chosen. See
  // 067_leadsource_nationwide_provider.sql's header for the full design.
  app.get('/leadsource/nationwide-provider', async (req) => {
    req.requireRole('viewer');
    await requireLeadSourceEnabled(req);
    return req.db(async (q) => {
      const org = await q.one<{ modules: Record<string, boolean> | null }>(
        `SELECT modules FROM organizations WHERE id = $1`, [req.ctx.orgId],
      );
      const byoKey = await q.one(
        `SELECT provider, key_last4, status, last_tested_at, last_error, created_at
           FROM leadsource_nationwide_provider_keys WHERE org_id = app.current_org() AND revoked_at IS NULL`,
      );
      return {
        platform_access: isModuleEnabled(org?.modules, 'leadsource_nationwide_provider', false),
        byo_key: byoKey,
      };
    });
  });

  app.put('/leadsource/nationwide-provider-key', async (req) => {
    req.requireRole('owner');
    const sess = req.requireAuth();
    await requireLeadSourceEnabled(req);
    const { provider, key } = z.object({
      provider: z.string().trim().min(2).max(60),
      key: z.string().trim().min(8).max(300),
    }).parse(req.body);

    const { enc, iv, tag } = encryptSecret(key);
    const last4 = key.slice(-4);

    return req.db(async (q) => {
      await q.exec(
        `INSERT INTO leadsource_nationwide_provider_keys (org_id, provider, key_enc, key_iv, key_tag, key_last4, created_by)
         VALUES (app.current_org(), $1, $2, $3, $4, $5, $6)
         ON CONFLICT (org_id, provider) WHERE revoked_at IS NULL DO UPDATE SET
           key_enc = $2, key_iv = $3, key_tag = $4, key_last4 = $5,
           status = 'untested', last_tested_at = NULL, last_error = NULL, created_by = $6, created_at = now()`,
        [provider, enc, iv, tag, last4, sess.user_id],
      );
      await audit(q, { orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'leadsource.nationwide_key.save', ip: req.ip, diff: { provider, key_last4: last4 } });
      return { ok: true };
    });
  });

  app.post('/leadsource/nationwide-provider-key/test', async (req) => {
    req.requireRole('owner');
    await requireLeadSourceEnabled(req);
    const row = await req.db((q) =>
      q.one<{ id: string }>(
        `SELECT id FROM leadsource_nationwide_provider_keys WHERE org_id = app.current_org() AND revoked_at IS NULL`,
      ),
    );
    if (!row) throw new HttpError(404, 'No key saved yet', 'not_found');
    // Nothing to call yet — no vendor is wired into sources.py. Reported
    // honestly as "untested" rather than faking an ok/invalid result.
    return { result: 'untested', detail: 'No nationwide provider is wired up yet — this key will be used once one is.' };
  });

  app.delete('/leadsource/nationwide-provider-key', async (req) => {
    req.requireRole('owner');
    const sess = req.requireAuth();
    await requireLeadSourceEnabled(req);

    return req.db(async (q) => {
      const row = await q.one<{ id: string }>(
        `UPDATE leadsource_nationwide_provider_keys SET revoked_at = now()
          WHERE org_id = app.current_org() AND revoked_at IS NULL
        RETURNING id`,
      );
      if (!row) throw new HttpError(404, 'No key saved yet', 'not_found');
      await audit(q, { orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'leadsource.nationwide_key.remove', ip: req.ip });
      return { ok: true };
    });
  });
}
