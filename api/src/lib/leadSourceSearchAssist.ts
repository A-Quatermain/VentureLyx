/**
 * Venturelyx :: LeadSource AI filter-assist — plain English in, a
 * structured filter object out. Never runs a search itself and never
 * streams prose to the user: the whole point is a short JSON object the
 * UI renders as editable chips BEFORE anything runs (per the v2 spec —
 * "shown as editable chips before anything runs, never silently").
 * Same non-streaming-collect pattern as growClassify.ts's
 * classifyReply() — a one-shot structured answer, not a conversation.
 */
import { resolveAIContext, streamAI, logAiUsage, type AIStreamEvent } from './ai.js';
import { FL_ZIP_COUNTY } from './flZipCounty.js';
import { getStateCatalog } from './leadSourceStateCatalog.js';
import type { Querier } from './db.js';

const FEATURE = 'leadsource_search_assist' as const;

const VALID_FILING_TYPES = ['DOMP', 'FLAL', 'FORP', 'FORL', 'DOMNP', 'FORNP', 'FORLP', 'DOMLP'];
const VALID_FL_COUNTIES = [...new Set(Object.values(FL_ZIP_COUNTY).flat())].sort();

// county vs. city granularity per live state — mirrors
// workers/leadsource/sources.py's geo_granularity (FL/NY/PA have a real
// county column; CO/CT don't and are matched by city instead). Kept in
// sync by hand like routes/leadsource.ts's SOURCE_META.
const COUNTY_GRANULARITY_STATES = new Set(['FL', 'NY', 'PA']);

export interface AssistedFilters {
  states: string[];
  counties: string[];
  cities: string[];
  zips: string[];
  filing_types: string[];
  file_date_window_days: number;
  name_keywords: string[];
  include_dba: boolean;
}

function buildSystemPrompt(liveStates: Array<{ state: string; name: string }>): string {
  const stateList = liveStates.map((s) => `${s.name} (${s.state}, ${COUNTY_GRANULARITY_STATES.has(s.state) ? 'matched by county' : 'matched by city'})`).join(', ');
  return (
    `You turn a plain-English lead-search request into a strict JSON filter object — nothing else, ` +
    `no prose, no markdown fences. Output exactly these keys: ` +
    `{"states": string[], "counties": string[], "cities": string[], "zips": string[], "filing_types": string[], ` +
    `"file_date_window_days": number, "name_keywords": string[], "include_dba": boolean}. ` +
    `Venturelyx currently has live data for: ${stateList}. ` +
    `states is the 2-letter codes (from that list only — never invent a state Venturelyx doesn't cover) the request ` +
    `is about; if no state is named or implied, leave states empty rather than guessing one. ` +
    `For a state "matched by county", put county names (uppercase, no "COUNTY" suffix) in counties, never cities — ` +
    `for a state "matched by city", put city names (uppercase) in cities instead; never put a city name where a ` +
    `county is expected or vice versa. ` +
    `Valid filing_types (Florida only — no other state has anything equivalent here): DOMP (domestic for-profit), ` +
    `FLAL (Florida LLC), FORP (foreign for-profit), FORL (foreign LLC), DOMNP (domestic non-profit), FORNP (foreign ` +
    `non-profit), DOMLP/FORLP (limited partnership). If Florida is in scope and the request doesn't name a ` +
    `structure, default filing_types to ["DOMP","FLAL","FORP","FORL"]; leave it empty for a request about no other state. ` +
    `Valid Florida county names (uppercase, no "COUNTY" suffix): ${VALID_FL_COUNTIES.join(', ')} — only use a name ` +
    `from that exact list for Florida, never invent one. For every other county-matched state there's no fixed ` +
    `list here; use the real county name you're confident the request means. ` +
    `file_date_window_days defaults to 30 if nothing is said about recency. name_keywords are plain words to match ` +
    `against the business name (e.g. "plumbing", "roofing") — never invent a keyword the user didn't imply. ` +
    `include_dba is true only if fictitious names / DBAs were explicitly asked for (a Florida-only concept — leave ` +
    `it false for any request not about Florida).`
  );
}

function parseFilters(text: string, liveStateCodes: Set<string>): AssistedFilters | null {
  try {
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return null;
    const parsed = JSON.parse(match[0]);
    const flCountySet = new Set(VALID_FL_COUNTIES);
    let states: string[] = Array.isArray(parsed.states)
      ? [...new Set<string>(
          parsed.states
            .filter((s: unknown): s is string => typeof s === 'string' && liveStateCodes.has(s.toUpperCase()))
            .map((s: string) => s.toUpperCase()),
        )]
      : [];

    const rawCounties: string[] = Array.isArray(parsed.counties) ? parsed.counties.filter((c: unknown): c is string => typeof c === 'string') : [];
    // A proposed county from Florida's own validated list is trusted even
    // when the model never said "Florida"/"FL" out loud — "Palm Beach
    // County" names a real FL county on its own — and completes states
    // with FL, a stronger signal than an empty states list.
    if (!states.includes('FL') && rawCounties.some((c) => flCountySet.has(c))) states = [...states, 'FL'];

    const onlyFl = states.length > 0 && states.every((s) => s === 'FL');
    const noFl = states.length > 0 && !states.includes('FL');
    return {
      states,
      // FL's own whitelist is the only one this app has — a county
      // proposed for FL must be a real FL county; a county proposed
      // for NY/PA (the other county-granularity states) has no such
      // list to check against, so it's trusted as-is.
      counties: onlyFl ? rawCounties.filter((c) => flCountySet.has(c)) : rawCounties,
      cities: Array.isArray(parsed.cities) ? parsed.cities.filter((c: unknown) => typeof c === 'string') : [],
      zips: Array.isArray(parsed.zips) ? parsed.zips.filter((z: unknown) => typeof z === 'string') : [],
      filing_types: noFl ? [] : (Array.isArray(parsed.filing_types)
        ? parsed.filing_types.filter((t: unknown) => typeof t === 'string' && VALID_FILING_TYPES.includes(t))
        : []),
      file_date_window_days: Number.isFinite(parsed.file_date_window_days) ? Math.max(1, Math.min(365, parsed.file_date_window_days)) : 30,
      name_keywords: Array.isArray(parsed.name_keywords) ? parsed.name_keywords.filter((k: unknown) => typeof k === 'string') : [],
      include_dba: noFl ? false : parsed.include_dba === true,
    };
  } catch {
    return null;
  }
}

/** Returns null on any failure (cap exceeded, model error, unparseable
 *  output) — the caller falls back to an empty/default filter set for the
 *  owner to edit by hand, never a thrown error over what's explicitly an
 *  assist, not a requirement. */
export async function assistSearchFilters(q: Querier, orgId: string, request: string): Promise<AssistedFilters | null> {
  const ctx = await resolveAIContext(q, orgId, FEATURE);
  if (ctx.capExceeded) return null;

  const catalog = await getStateCatalog(q);
  const liveStates = catalog.filter((c) => c.access === 'available').map((c) => ({ state: c.state, name: c.name }));
  const liveStateCodes = new Set(liveStates.map((s) => s.state));

  let text = '';
  try {
    const gen = streamAI({
      orgId,
      feature: FEATURE,
      system: buildSystemPrompt(liveStates),
      messages: [{ role: 'user', content: request }],
      maxTokens: 500,
      providerPreference: ctx.providerPreference,
      clients: ctx.clients,
      modelOverride: ctx.modelOverride,
      onUsage: (usage) => logAiUsage(q, { orgId, feature: FEATURE, ...usage }),
    });
    for await (const event of gen as AsyncGenerator<AIStreamEvent>) {
      if (event.type === 'delta') text += event.text;
    }
  } catch {
    return null;
  }
  return parseFilters(text, liveStateCodes);
}
