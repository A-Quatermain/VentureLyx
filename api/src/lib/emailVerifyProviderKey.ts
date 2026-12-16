/**
 * Venturelyx :: bring-your-own ZeroBounce key — shared by Grow
 * (verify-on-import, growEmailVerify.ts) and LeadSource (enrich.py, which
 * reads the same email_verify_provider_keys table directly over its own
 * Postgres connection). This file is the Node side: the live "Test key"
 * check and the decrypt-for-use helper routes/grow.ts calls before
 * verifying an import batch.
 */
import { decryptSecret } from './auth.js';
import type { Querier } from './db.js';

export type ZeroBounceTestResult = 'ok' | 'invalid' | 'error';

export async function testZeroBounceKey(
  apiKey: string,
): Promise<{ result: ZeroBounceTestResult; detail: string | null; credits: number | null }> {
  try {
    const url = `https://api.zerobounce.net/v2/getcredits?api_key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return { result: 'error', detail: `HTTP ${res.status}`, credits: null };
    const body = await res.json() as { Credits?: string; error?: string };
    if (body.error) return { result: 'invalid', detail: body.error, credits: null };
    const credits = Number(body.Credits);
    if (!Number.isFinite(credits) || credits < 0) {
      return { result: 'invalid', detail: 'Key rejected — ZeroBounce reported no usable credit balance.', credits: null };
    }
    return { result: 'ok', detail: null, credits };
  } catch (err) {
    return { result: 'error', detail: err instanceof Error ? err.message : String(err), credits: null };
  }
}

/** Decrypted key for this org, or null if none saved — callers treat null
 *  as "verification skipped," never as an error. */
export async function getOrgZeroBounceKey(q: Querier): Promise<string | null> {
  const row = await q.one<{ key_enc: Buffer; key_iv: Buffer; key_tag: Buffer }>(
    `SELECT key_enc, key_iv, key_tag FROM email_verify_provider_keys
      WHERE org_id = app.current_org() AND provider = 'zerobounce' AND revoked_at IS NULL AND status != 'invalid'`,
  );
  if (!row) return null;
  return decryptSecret(row.key_enc, row.key_iv, row.key_tag);
}
