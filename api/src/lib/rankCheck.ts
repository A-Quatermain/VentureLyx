/**
 * Venturelyx :: DataForSEO SERP rank checking. Dormant until
 * DATAFORSEO_LOGIN/DATAFORSEO_PASSWORD are set — same "exists but does
 * nothing" posture as lib/turnstile.ts and lib/webPush.ts. Vendor was
 * sized and picked 2026-12-24 (docs/ROADMAP.md's Backlog): pay-as-you-go
 * with no monthly subscription, cheapest per-check rate of the vendors
 * compared at this feature's near-zero current volume, and the strongest
 * location targeting of the group.
 *
 * Uses the Live Google Organic SERP endpoint — https://docs.dataforseo.com/
 * v3/serp/google/organic/live/regular/ — a synchronous call that returns
 * the result in the same request, rather than DataForSEO's async
 * Standard-queue submit/poll flow. At this volume the live endpoint's
 * ~3x higher per-call cost is a few dollars a month either way, and it
 * avoids building a second cron job just to collect results later.
 *
 * Two things here are UNVERIFIED against a real account (none existed
 * while this was written) and must be confirmed with one real call
 * before this is trusted:
 *   1. Whether an organic result's `domain` field includes a "www."
 *      prefix. domainsMatch() below normalizes both sides (strip
 *      protocol, "www.", trailing slash, lowercase) so it's correct
 *      either way regardless of which DataForSEO actually does.
 *   2. The exact `location_name` string format for a US city — the docs'
 *      only example is non-US ("London,England,United Kingdom"). Rather
 *      than guess the US format and risk silently checking the wrong
 *      city, resolveLocation() only ever returns a location_name for a
 *      keyword with a real city+state on file, built from the documented
 *      "City,Region,Country" shape with the state's full name (a US
 *      postal abbreviation alone is very unlikely to resolve) — and a
 *      keyword with no location on file, or a location resolution that
 *      comes back empty from the API, correctly falls back to the
 *      whole-country code instead of silently using a wrong city.
 */

const LOGIN = process.env.DATAFORSEO_LOGIN;
const PASSWORD = process.env.DATAFORSEO_PASSWORD;

export const RANK_CHECK_CONFIGURED = !!(LOGIN && PASSWORD);

// "United States" — https://docs.dataforseo.com/v3/serp/google/locations/
// lists this as 2840. Used whenever a keyword has no location on file, or
// a city-level location_name comes back with no usable result.
export const US_LOCATION_CODE = 2840;

const US_STATE_NAMES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
  CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri',
  MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio',
  OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont',
  VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
  DC: 'District of Columbia',
};

export interface RankCheckLocation {
  name: string;      // locations.name, e.g. 'Coral Springs'
  region: string | null; // locations.region, e.g. 'FL'
  country: string;   // locations.country, e.g. 'US'
}

// Returns a DataForSEO location_name for a real US city+state, or null —
// never a guess. A null result means the caller should pass
// US_LOCATION_CODE instead, not omit location entirely.
export function resolveLocationName(loc: RankCheckLocation | null): string | null {
  if (!loc || loc.country !== 'US' || !loc.region) return null;
  const stateName = US_STATE_NAMES[loc.region.toUpperCase()];
  if (!stateName) return null;
  return `${loc.name},${stateName},United States`;
}

function normalizeDomain(d: string): string {
  return d
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '');
}

export function domainsMatch(a: string, b: string): boolean {
  return normalizeDomain(a) === normalizeDomain(b);
}

export interface RankCheckResult {
  position: number | null; // null = not found in the organic results checked
  url: string | null;
  serpFeatures: string[];
}

interface DataForSeoOrganicItem {
  type: string;
  rank_absolute?: number;
  domain?: string;
  url?: string;
}

interface DataForSeoResult {
  item_types?: string[];
  items?: DataForSeoOrganicItem[];
}

interface DataForSeoTask {
  status_code: number;
  status_message: string;
  result?: DataForSeoResult[];
}

interface DataForSeoResponse {
  status_code: number;
  status_message: string;
  tasks?: DataForSeoTask[];
}

// Checked, never guessed: this is the one spot in this file depth is
// capped — 100 organic results is already far past where a real SEO
// client cares about their own position, and keeps one request cheap.
const CHECK_DEPTH = 100;

/**
 * Returns null on any failure (network error, non-20000 status, no
 * usable task) — never throws. Callers must treat null as "couldn't get
 * an answer today," skip the keyword, and leave yesterday's row alone;
 * never write a position of 0 or null into seo_rankings on a failure,
 * which would read as "this page dropped out of the results" when the
 * truth is just "the check failed."
 */
export async function checkKeywordRanking(
  phrase: string,
  domain: string,
  location: RankCheckLocation | null,
): Promise<RankCheckResult | null> {
  if (!RANK_CHECK_CONFIGURED) return null;

  const locationName = resolveLocationName(location);
  const task: Record<string, unknown> = {
    keyword: phrase,
    language_code: 'en',
    depth: CHECK_DEPTH,
  };
  if (locationName) task.location_name = locationName;
  else task.location_code = US_LOCATION_CODE;

  let res: Response;
  try {
    res = await fetch('https://api.dataforseo.com/v3/serp/google/organic/live/regular', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${Buffer.from(`${LOGIN}:${PASSWORD}`).toString('base64')}`,
      },
      body: JSON.stringify([task]),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    console.error('rankCheck: request failed', err);
    return null;
  }

  if (!res.ok) {
    console.error(`rankCheck: HTTP ${res.status} for "${phrase}"`);
    return null;
  }

  let body: DataForSeoResponse;
  try {
    body = (await res.json()) as DataForSeoResponse;
  } catch (err) {
    console.error('rankCheck: could not parse response', err);
    return null;
  }

  const task0 = body.tasks?.[0];
  if (!task0 || task0.status_code !== 20000) {
    console.error(`rankCheck: task failed for "${phrase}": ${task0?.status_message ?? body.status_message ?? 'no task returned'}`);
    return null;
  }

  const result0 = task0.result?.[0];
  if (!result0) return { position: null, url: null, serpFeatures: [] };

  const organic = (result0.items ?? []).find(
    (item) => item.type === 'organic' && item.domain && domainsMatch(item.domain, domain),
  );

  return {
    position: organic?.rank_absolute ?? null,
    url: organic?.url ?? null,
    serpFeatures: result0.item_types ?? [],
  };
}
