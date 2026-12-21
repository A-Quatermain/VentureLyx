/**
 * Venturelyx :: email verification provider interface.
 *
 * Was ZeroBounce-only (emailVerifyProviderKey.ts, now folded into this
 * file). Part A widens it to a small provider interface so MillionVerifier
 * and NeverBounce can be BYO keys too — same table
 * (email_verify_provider_keys, 056_email_verify_provider_key.sql /
 * 060_email_verify_providers.sql), one row per provider an org has saved a
 * key for. Which one is actually USED is a separate, explicit choice
 * (organizations.settings.email_verify_active_provider) — saving a second
 * key never silently switches an org off the first.
 *
 * Shared by Grow (verify-on-import, growEmailVerify.ts), LeadSource
 * (enrich.py — reads the same table/setting directly over its own Postgres
 * connection, so ANY status/reason string this file invents must also be
 * mirrored there) and Settings (routes/settings.ts's CRUD + "Test key").
 */
import { decryptSecret } from './auth.js';
import type { Querier } from './db.js';

export type EmailVerifyProviderKind = 'zerobounce' | 'millionverifier' | 'neverbounce';
export const EMAIL_VERIFY_PROVIDERS: EmailVerifyProviderKind[] = ['zerobounce', 'millionverifier', 'neverbounce'];

export const EMAIL_VERIFY_PROVIDER_LABEL: Record<EmailVerifyProviderKind, string> = {
  zerobounce: 'ZeroBounce',
  millionverifier: 'MillionVerifier',
  neverbounce: 'NeverBounce',
};

export type ProviderTestOutcome = 'ok' | 'invalid' | 'error';

export interface ProviderTestResult {
  result: ProviderTestOutcome;
  detail: string | null;
  credits: number | null;
}

// growEmailVerify.ts's contract, unchanged from the ZeroBounce-only
// version: verdict=null here means "provider confidently says this
// mailbox is bad" (caller excludes the row) — NOT the same as this
// module's verify() returning null, which means "couldn't get an
// answer at all" (caller falls back to unverified/held, never excluded
// just because a provider call failed or timed out).
export type EmailVerifyVerdict = 'valid' | 'risky' | 'unknown';
export interface ProviderVerdict {
  verdict: EmailVerifyVerdict | null;
  reason: string;
}

interface ProviderAdapter {
  testKey(apiKey: string): Promise<ProviderTestResult>;
  verify(email: string, apiKey: string): Promise<ProviderVerdict | null>;
}

// ---- ZeroBounce ------------------------------------------------------------
// https://www.zerobounce.net/docs/email-validation-api-quickstart/
const ZEROBOUNCE_STATUS_MAP: Record<string, ProviderVerdict> = {
  valid: { verdict: 'valid', reason: 'provider:valid' },
  invalid: { verdict: null, reason: 'provider:invalid' },
  spamtrap: { verdict: null, reason: 'provider:spamtrap' },
  abuse: { verdict: null, reason: 'provider:abuse' },
  do_not_mail: { verdict: null, reason: 'provider:do_not_mail' },
  'catch-all': { verdict: 'unknown', reason: 'provider:catch_all' },
  unknown: { verdict: 'unknown', reason: 'provider:unknown' },
};

const zeroBounceAdapter: ProviderAdapter = {
  async testKey(apiKey) {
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
  },
  async verify(email, apiKey) {
    try {
      const url = `https://api.zerobounce.net/v2/validate?api_key=${encodeURIComponent(apiKey)}&email=${encodeURIComponent(email)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
      if (!res.ok) return null;
      const body = await res.json() as { status?: string };
      const mapped = body.status ? ZEROBOUNCE_STATUS_MAP[body.status] : undefined;
      if (!mapped) return { verdict: 'unknown', reason: `provider:${body.status ?? 'unrecognized'}` };
      return mapped;
    } catch {
      return null;
    }
  },
};

// ---- MillionVerifier --------------------------------------------------
// https://www.millionverifier.com/pricing/api/ — single-email verify
// returns `result` in ok|catch_all|unknown|disposable|invalid|error.
// `error` here is the PROVIDER itself reporting it couldn't verify
// (mailbox timeout, etc.) — not a transport failure, but we treat it the
// same way (fall through to null -> unverified, never excluded).
const MILLIONVERIFIER_STATUS_MAP: Record<string, ProviderVerdict> = {
  ok: { verdict: 'valid', reason: 'provider:ok' },
  invalid: { verdict: null, reason: 'provider:invalid' },
  disposable: { verdict: null, reason: 'provider:disposable' },
  catch_all: { verdict: 'unknown', reason: 'provider:catch_all' },
  unknown: { verdict: 'unknown', reason: 'provider:unknown' },
};

const millionVerifierAdapter: ProviderAdapter = {
  async testKey(apiKey) {
    try {
      const url = `https://api.millionverifier.com/api/v3/credits?api=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
      if (!res.ok) return { result: 'error', detail: `HTTP ${res.status}`, credits: null };
      const body = await res.json() as { credits?: number; error?: string };
      if (body.error) return { result: 'invalid', detail: body.error, credits: null };
      const credits = Number(body.credits);
      if (!Number.isFinite(credits) || credits < 0) {
        return { result: 'invalid', detail: 'Key rejected — MillionVerifier reported no usable credit balance.', credits: null };
      }
      return { result: 'ok', detail: null, credits };
    } catch (err) {
      return { result: 'error', detail: err instanceof Error ? err.message : String(err), credits: null };
    }
  },
  async verify(email, apiKey) {
    try {
      const url = `https://api.millionverifier.com/api/v3/?api=${encodeURIComponent(apiKey)}&email=${encodeURIComponent(email)}&timeout=10`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
      if (!res.ok) return null;
      const body = await res.json() as { result?: string; error?: string };
      if (body.error) return null;
      const mapped = body.result ? MILLIONVERIFIER_STATUS_MAP[body.result] : undefined;
      if (!mapped) return body.result ? { verdict: 'unknown', reason: `provider:${body.result}` } : null;
      return mapped;
    } catch {
      return null;
    }
  },
};

// ---- NeverBounce --------------------------------------------------------
// https://developers.neverbounce.com/ — single check returns `result` in
// valid|invalid|disposable|catchall|unknown, under a top-level
// `status: "success"`; any other top-level status (auth_failure,
// general_failure, bad_referrer, throttle_triggered) is a provider/account
// problem, not a verdict on the email — falls through to null.
const NEVERBOUNCE_STATUS_MAP: Record<string, ProviderVerdict> = {
  valid: { verdict: 'valid', reason: 'provider:valid' },
  invalid: { verdict: null, reason: 'provider:invalid' },
  disposable: { verdict: null, reason: 'provider:disposable' },
  catchall: { verdict: 'unknown', reason: 'provider:catchall' },
  unknown: { verdict: 'unknown', reason: 'provider:unknown' },
};

const neverBounceAdapter: ProviderAdapter = {
  async testKey(apiKey) {
    try {
      const url = `https://api.neverbounce.com/v4/account/info?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
      if (!res.ok) return { result: 'error', detail: `HTTP ${res.status}`, credits: null };
      const body = await res.json() as {
        status?: string; message?: string;
        credits_info?: { paid_credits_remaining?: number; free_credits_remaining?: number };
      };
      if (body.status !== 'success') return { result: 'invalid', detail: body.message ?? body.status ?? 'rejected', credits: null };
      const credits = body.credits_info?.paid_credits_remaining ?? body.credits_info?.free_credits_remaining ?? 0;
      return { result: 'ok', detail: null, credits };
    } catch (err) {
      return { result: 'error', detail: err instanceof Error ? err.message : String(err), credits: null };
    }
  },
  async verify(email, apiKey) {
    try {
      const url = `https://api.neverbounce.com/v4/single/check?key=${encodeURIComponent(apiKey)}&email=${encodeURIComponent(email)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
      if (!res.ok) return null;
      const body = await res.json() as { status?: string; result?: string };
      if (body.status !== 'success') return null;
      const mapped = body.result ? NEVERBOUNCE_STATUS_MAP[body.result] : undefined;
      if (!mapped) return body.result ? { verdict: 'unknown', reason: `provider:${body.result}` } : null;
      return mapped;
    } catch {
      return null;
    }
  },
};

const ADAPTERS: Record<EmailVerifyProviderKind, ProviderAdapter> = {
  zerobounce: zeroBounceAdapter,
  millionverifier: millionVerifierAdapter,
  neverbounce: neverBounceAdapter,
};

export function testProviderKey(provider: EmailVerifyProviderKind, apiKey: string): Promise<ProviderTestResult> {
  return ADAPTERS[provider].testKey(apiKey);
}

export function verifyWithProvider(
  provider: EmailVerifyProviderKind, email: string, apiKey: string,
): Promise<ProviderVerdict | null> {
  return ADAPTERS[provider].verify(email, apiKey);
}

/** This org's chosen active provider, decrypted and ready to call — or
 *  null if it has none set up (no active provider chosen, no key saved
 *  for the active provider, or that key is marked invalid). Callers treat
 *  null exactly as the old getOrgZeroBounceKey() null: "verification
 *  skipped," never an error. */
export async function getActiveEmailVerifyProvider(
  q: Querier,
): Promise<{ provider: EmailVerifyProviderKind; apiKey: string } | null> {
  const org = await q.one<{ settings: Record<string, unknown> | null }>(
    `SELECT settings FROM organizations WHERE id = app.current_org()`,
  );
  // Unset -> 'zerobounce': every org that saved a key before Part A must
  // keep working with no config change (see 060_email_verify_providers.sql).
  const active = (org?.settings?.email_verify_active_provider as string | undefined) ?? 'zerobounce';
  if (!EMAIL_VERIFY_PROVIDERS.includes(active as EmailVerifyProviderKind)) return null;
  const provider = active as EmailVerifyProviderKind;

  const row = await q.one<{ key_enc: Buffer; key_iv: Buffer; key_tag: Buffer }>(
    `SELECT key_enc, key_iv, key_tag FROM email_verify_provider_keys
      WHERE org_id = app.current_org() AND provider = $1 AND revoked_at IS NULL AND status != 'invalid'`,
    [provider],
  );
  if (!row) return null;
  return { provider, apiKey: decryptSecret(row.key_enc, row.key_iv, row.key_tag) };
}
