/**
 * Venturelyx :: Meta Pixel + Conversions API, server side.
 *
 * Bring-your-own Meta dataset (058_meta_capi_high_value_leads.sql) —
 * one integration per org, same vault-encrypted-credential convention
 * as every other BYOK integration in this app (emailVerifyProviderKey.ts).
 *
 * Every call here is best-effort: it never throws past this file. The
 * callers (operateIntake.ts, operate.ts's deal-stage route,
 * growthScans.ts's unlock route, billing.ts's invoice.paid, the public
 * registration route) all fire a lead/signup/payment flow that must
 * complete regardless of whether Meta's API is up — "failures on the
 * admin health card, never block lead flow" per the brief. Failures
 * persist to meta_capi_integrations.status/last_error (the Settings
 * card reads that) and to the party's timeline when there's a party to
 * attach to.
 */
import { createHash } from 'node:crypto';
import { decryptSecret } from './auth.js';
import { logTimeline } from './timeline.js';
import type { Querier } from './db.js';

const GRAPH_API_VERSION = 'v21.0';

export type MetaEventName =
  | 'Lead' | 'QualifiedLead' | 'Purchase'
  | 'PageView' | 'CompleteRegistration' | 'StartTrial';

interface MetaIntegrationRow {
  id: string;
  dataset_id: string;
  access_token_enc: Buffer;
  access_token_iv: Buffer;
  access_token_tag: Buffer;
  test_event_code: string | null;
  map_lead: boolean;
  map_qualified_lead: boolean;
  map_purchase: boolean;
}

export async function getOrgMetaIntegration(q: Querier, orgId: string): Promise<MetaIntegrationRow | null> {
  return q.one<MetaIntegrationRow>(
    `SELECT id, dataset_id, access_token_enc, access_token_iv, access_token_tag,
            test_event_code, map_lead, map_qualified_lead, map_purchase
       FROM meta_capi_integrations WHERE org_id = $1`,
    [orgId],
  );
}

function sha256Lower(input: string): string {
  return createHash('sha256').update(input.trim().toLowerCase()).digest('hex');
}

// Meta wants digits only, no leading '+', country code included — same
// normalization Meta's own docs show (strip everything but [0-9]).
function normalizePhone(phone: string): string {
  return phone.replace(/[^0-9]/g, '');
}

function hashedUserData(input: { email?: string | null; phone?: string | null }): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (input.email) out.em = [sha256Lower(input.email)];
  if (input.phone) {
    const digits = normalizePhone(input.phone);
    if (digits) out.ph = [sha256Lower(digits)];
  }
  return out;
}

export interface MetaEventInput {
  eventName: MetaEventName;
  eventId: string;
  email?: string | null;
  phone?: string | null;
  value?: number | null;
  currency?: string | null;
  sourceUrl?: string | null;
}

function buildEvent(input: MetaEventInput): Record<string, unknown> {
  const event: Record<string, unknown> = {
    event_name: input.eventName,
    event_time: Math.floor(Date.now() / 1000),
    event_id: input.eventId,
    action_source: 'website',
    user_data: hashedUserData(input),
  };
  if (input.sourceUrl) event.event_source_url = input.sourceUrl;
  if (input.value != null) event.custom_data = { value: input.value, currency: input.currency ?? 'USD' };
  return event;
}

async function postToGraphApi(
  datasetId: string, accessToken: string, event: Record<string, unknown>, testEventCode: string | null,
): Promise<{ ok: boolean; detail: string | null }> {
  const url = `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(datasetId)}/events`;
  const payload: Record<string, unknown> = { data: [event], access_token: accessToken };
  if (testEventCode) payload.test_event_code = testEventCode;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    const body = await res.text();
    if (res.ok) return { ok: true, detail: null };
    return { ok: false, detail: `Meta API ${res.status}: ${body.slice(0, 500)}` };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

// Three tries, short exponential backoff — a transient Graph API blip
// shouldn't cost an org a conversion event, but this still has to clear
// in well under the caller's own request lifecycle (none of the
// callers await this before responding — see the file header), so no
// job-queue round-trip, just a few fast retries in-process.
const RETRY_DELAYS_MS = [0, 2_000, 6_000];

async function sendWithRetry(
  datasetId: string, accessToken: string, event: Record<string, unknown>, testEventCode: string | null,
): Promise<{ ok: boolean; detail: string | null }> {
  let last: { ok: boolean; detail: string | null } = { ok: false, detail: 'never attempted' };
  for (const delay of RETRY_DELAYS_MS) {
    if (delay) await new Promise((resolve) => { setTimeout(resolve, delay); });
    last = await postToGraphApi(datasetId, accessToken, event, testEventCode);
    if (last.ok) return last;
  }
  return last;
}

async function recordResult(q: Querier, integrationId: string, result: { ok: boolean; detail: string | null }): Promise<void> {
  await q.exec(
    `UPDATE meta_capi_integrations SET status = $2, last_error = $3, last_tested_at = now() WHERE id = $1`,
    [integrationId, result.ok ? 'ok' : 'error', result.detail],
  );
}

/** Fetches the org's integration, checks the mapping toggle for Lead/
 *  QualifiedLead/Purchase (no toggle for the funnel-only event names —
 *  those are Part 3's internal-org tracking, always on once connected),
 *  sends, and logs. Never throws. No-op (silently) if the org has no
 *  integration saved — "verification skipped," same posture as the
 *  ZeroBounce BYOK integration when no key is on file. */
export async function sendOrgMetaEvent(
  q: Querier, orgId: string, input: MetaEventInput,
  opts?: { partyId?: string | null },
): Promise<void> {
  try {
    const row = await getOrgMetaIntegration(q, orgId);
    if (!row) return;

    const toggleKey = input.eventName === 'Lead' ? 'map_lead'
      : input.eventName === 'QualifiedLead' ? 'map_qualified_lead'
      : input.eventName === 'Purchase' ? 'map_purchase'
      : null;
    if (toggleKey && !row[toggleKey]) return;

    const accessToken = decryptSecret(row.access_token_enc, row.access_token_iv, row.access_token_tag);
    const event = buildEvent(input);
    const result = await sendWithRetry(row.dataset_id, accessToken, event, row.test_event_code);
    await recordResult(q, row.id, result);

    if (opts?.partyId) {
      await logTimeline(q, {
        orgId, partyId: opts.partyId, eventType: 'meta_capi.send', module: 'operate',
        title: result.ok
          ? `Sent "${input.eventName}" to Meta`
          : `Meta send failed: ${input.eventName}`,
        actorType: 'system',
        payload: { eventName: input.eventName, eventId: input.eventId, ok: result.ok, detail: result.detail },
      });
    }
  } catch {
    // Genuinely last-resort — sendWithRetry/postToGraphApi already catch
    // their own failures into `result`; this only guards the DB writes
    // above (e.g. a dropped connection mid-UPDATE), which must still
    // never surface to a caller whose own lead/signup/payment flow has
    // already succeeded.
  }
}

/** "Send test event" button — Settings calls this directly against a
 *  freshly-saved (possibly not-yet-tested) integration, with a
 *  synthetic event, and wants the raw result back to show inline
 *  rather than only a persisted status. */
export async function testMetaIntegration(
  datasetId: string, accessToken: string, testEventCode: string | null,
): Promise<{ ok: boolean; detail: string | null }> {
  const event = buildEvent({
    eventName: 'Lead',
    eventId: `test-${Date.now()}`,
    email: 'test@example.com',
  });
  return postToGraphApi(datasetId, accessToken, event, testEventCode);
}
