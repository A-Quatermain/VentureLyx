/**
 * Venturelyx :: Sign in with Google / Microsoft. Part 4 of the 2026-12-22
 * brief, built "code only" — this ships the whole mechanism, but no real
 * Google/Microsoft OAuth app exists yet, and this file does not create
 * one (that happens in each provider's own developer console, by a
 * human, with real billing/branding/verification implications — not
 * something to do on someone's behalf from here). Until
 * GOOGLE_OAUTH_CLIENT_ID/SECRET or MICROSOFT_OAUTH_CLIENT_ID/SECRET are
 * set, providerConfig() returns null for that provider and
 * routes/oauth.ts refuses it with a 404 — same "missing config means the
 * feature doesn't exist yet" shape as every other optional integration in
 * this codebase (MinIO, SMTP, Stripe webhooks), not a 500 or a
 * half-working button.
 *
 * Redirect URIs to register once real apps exist (exact strings, no
 * trailing slash):
 *   Google:    {PUBLIC_API_BASE_URL}/auth/oauth/google/callback
 *   Microsoft: {PUBLIC_API_BASE_URL}/auth/oauth/microsoft/callback
 *   (defaults to https://api.venturelyx.com/v1 if PUBLIC_API_BASE_URL is
 *   unset — see api/src/lib/orgDataExport.ts's own constant of the same
 *   name for the existing convention this reuses.)
 * Scopes: `openid email profile` for both — nothing broader is needed
 * for sign-in/account-linking, which is all this does.
 *
 * id_token verification is real, not decoded-and-trusted: this fetches
 * each provider's live JWKS and checks the RS256 signature, expiry,
 * audience, and issuer by hand (no JWT library — Node's own
 * crypto.createPublicKey/crypto.verify already do RS256-over-JWK
 * natively, and a single-purpose "verify one RS256 id_token" doesn't
 * need a general-purpose JWT library's much larger surface). This
 * matters even while unconfigured: the code path is exactly what runs
 * the moment real credentials are added, so it is not a toy to be
 * hardened "later" — there is no later for an auth boundary.
 */
import { randomBytes, createHash, createPublicKey, verify as cryptoVerify } from 'node:crypto';
import type { Querier } from './db.js';

export type OAuthProvider = 'google' | 'microsoft';
export const OAUTH_PROVIDERS: OAuthProvider[] = ['google', 'microsoft'];

interface ProviderConfig {
  clientId: string;
  clientSecret: string;
  authorizeUrl: string;
  tokenUrl: string;
  jwksUrl: string;
  scope: string;
}

// GOOGLE_OAUTH_CLIENT_ID/SECRET are deliberately distinct from
// routes/integrations.ts's existing GOOGLE_CLIENT_ID/SECRET — that pair
// is a separate Google Cloud OAuth app for connecting an org's own
// Search Console property (scope: webmasters.readonly, consent per org),
// nothing to do with signing a person into Venturelyx itself (scope:
// openid email profile, consent once per user). Reusing one Google app
// for both is possible on Google's side, but keeping the env vars (and
// therefore the choice of whether to reuse or separate the actual app)
// distinct here means that decision stays available instead of being
// made by this naming.
export function providerConfig(provider: OAuthProvider): ProviderConfig | null {
  if (provider === 'google') {
    const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    if (!clientId || !clientSecret) return null;
    return {
      clientId, clientSecret,
      authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
      scope: 'openid email profile',
    };
  }
  if (provider === 'microsoft') {
    const clientId = process.env.MICROSOFT_OAUTH_CLIENT_ID;
    const clientSecret = process.env.MICROSOFT_OAUTH_CLIENT_SECRET;
    if (!clientId || !clientSecret) return null;
    // 'common' (the default) accepts both work/school (Azure AD) and
    // personal Microsoft accounts in the same flow — set
    // MICROSOFT_OAUTH_TENANT to a specific tenant GUID to restrict sign-
    // in to one organization instead.
    const tenant = process.env.MICROSOFT_OAUTH_TENANT || 'common';
    return {
      clientId, clientSecret,
      authorizeUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
      tokenUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
      jwksUrl: `https://login.microsoftonline.com/${tenant}/discovery/v2.0/keys`,
      scope: 'openid email profile',
    };
  }
  return null;
}

export function isProviderConfigured(provider: OAuthProvider): boolean {
  return providerConfig(provider) !== null;
}

function b64url(buf: Buffer): string {
  return buf.toString('base64url');
}

export function generatePkce(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = b64url(randomBytes(32));
  const codeChallenge = b64url(createHash('sha256').update(codeVerifier).digest());
  return { codeVerifier, codeChallenge };
}

export function newOAuthState(): string {
  return b64url(randomBytes(24));
}

export function buildAuthorizeUrl(
  provider: OAuthProvider,
  opts: { state: string; codeChallenge: string; redirectUri: string },
): string | null {
  const cfg = providerConfig(provider);
  if (!cfg) return null;
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: opts.redirectUri,
    response_type: 'code',
    scope: cfg.scope,
    state: opts.state,
    code_challenge: opts.codeChallenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  if (provider === 'google') params.set('access_type', 'online');
  return `${cfg.authorizeUrl}?${params.toString()}`;
}

interface TokenResponse {
  id_token?: string;
  error?: string;
  error_description?: string;
}

async function exchangeCode(
  provider: OAuthProvider, code: string, codeVerifier: string, redirectUri: string,
): Promise<string> {
  const cfg = providerConfig(provider);
  if (!cfg) throw new Error(`${provider} is not configured`);
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    code_verifier: codeVerifier,
  });
  const res = await fetch(cfg.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const json = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok || !json.id_token) {
    throw new Error(`token exchange failed: ${json.error ?? res.status} ${json.error_description ?? ''}`.trim());
  }
  return json.id_token;
}

interface Jwk { kid: string; [key: string]: unknown }

// 1h TTL, same shape as lib/email.ts's own resolveTransport cache — a
// provider's signing keys rotate on the order of weeks, not minutes, so
// refetching every callback would be pure waste.
const jwksCache = new Map<string, { keys: Jwk[]; expiresAt: number }>();

async function getJwks(jwksUrl: string): Promise<Jwk[]> {
  const cached = jwksCache.get(jwksUrl);
  if (cached && cached.expiresAt > Date.now()) return cached.keys;
  const res = await fetch(jwksUrl);
  if (!res.ok) throw new Error(`JWKS fetch failed: ${res.status}`);
  const { keys } = (await res.json()) as { keys: Jwk[] };
  jwksCache.set(jwksUrl, { keys, expiresAt: Date.now() + 60 * 60_000 });
  return keys;
}

export interface IdTokenClaims {
  sub: string;
  email?: string;
  email_verified?: boolean | string;
  name?: string;
  iss: string;
  aud: string;
  exp: number;
  tid?: string; // Microsoft only — the actual tenant this sign-in happened against
}

/** Real signature verification against the provider's live JWKS, plus
 *  exp/aud/iss checks — see this file's header for why that matters even
 *  unconfigured. Throws on any failure; never returns an unverified
 *  payload. */
async function verifyIdToken(provider: OAuthProvider, idToken: string): Promise<IdTokenClaims> {
  const cfg = providerConfig(provider);
  if (!cfg) throw new Error(`${provider} is not configured`);

  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('malformed id_token');
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];

  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as { kid: string; alg: string };
  if (header.alg !== 'RS256') throw new Error(`unsupported id_token alg: ${header.alg}`);

  const keys = await getJwks(cfg.jwksUrl);
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('no matching JWKS key for id_token');

  const publicKey = createPublicKey({ key: jwk as unknown as Record<string, unknown>, format: 'jwk' });
  const signedData = Buffer.from(`${headerB64}.${payloadB64}`);
  const signature = Buffer.from(sigB64, 'base64url');
  if (!cryptoVerify('RSA-SHA256', signedData, publicKey, signature)) {
    throw new Error('id_token signature verification failed');
  }

  const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as IdTokenClaims;
  if (!payload.exp || payload.exp * 1000 < Date.now()) throw new Error('id_token expired');
  if (payload.aud !== cfg.clientId) throw new Error('id_token audience mismatch');

  if (provider === 'google') {
    if (payload.iss !== 'https://accounts.google.com' && payload.iss !== 'accounts.google.com') {
      throw new Error('id_token issuer mismatch');
    }
  } else {
    // Microsoft's 'common' endpoint signs with whichever tenant the user
    // actually authenticated against, so there's no single fixed issuer
    // to compare to ahead of time — the check is that the issuer is
    // self-consistent with the token's own tid claim, exactly as
    // Microsoft's identity platform docs specify for multi-tenant apps.
    if (!payload.tid || payload.iss !== `https://login.microsoftonline.com/${payload.tid}/v2.0`) {
      throw new Error('id_token issuer mismatch');
    }
  }

  return payload;
}

export interface OAuthIdentity {
  email: string;
  emailVerified: boolean;
  name: string | null;
  providerUserId: string;
}

/** The whole callback-side exchange: code -> id_token -> verified claims.
 *  Throws on any step's failure — routes/oauth.ts turns that into a
 *  redirect back to sign-in with a generic error, never a stack trace to
 *  the browser. */
export async function completeOAuthExchange(
  provider: OAuthProvider, code: string, codeVerifier: string, redirectUri: string,
): Promise<OAuthIdentity> {
  const idToken = await exchangeCode(provider, code, codeVerifier, redirectUri);
  const claims = await verifyIdToken(provider, idToken);
  if (!claims.email) throw new Error(`${provider} did not return an email address`);

  // Google always sets this explicitly. Microsoft often omits it
  // entirely — work/school (Azure AD) accounts are vouched for by the
  // organization's own admin at account creation, and a personal
  // Microsoft account already had to verify its email to exist at all —
  // so an absent claim from Microsoft is treated as verified; an
  // explicit `false` from either provider is not.
  const emailVerified = provider === 'google'
    ? claims.email_verified === true || claims.email_verified === 'true'
    : claims.email_verified !== false && claims.email_verified !== 'false';

  return {
    email: claims.email.toLowerCase(),
    emailVerified,
    name: claims.name ?? null,
    providerUserId: claims.sub,
  };
}

export interface ResolvedOAuthUser {
  userId: string;
  isNewUser: boolean;
}

/**
 * The account-linking rule: an OAuth identity already on file always
 * resolves to the same user (normal repeat sign-in, no email lookup
 * involved at all). A first-time identity whose email matches an
 * existing user links into that account automatically ONLY if the email
 * is verified on at least one side — our own prior verification, or this
 * sign-in's own provider-verified claim. Neither side being verified
 * refuses the link outright (a pending-invite account with a password
 * never set yet, matched by an IdP that also won't vouch for the email,
 * is exactly the case this is for) rather than silently attaching a
 * stranger's sign-in method to someone else's account. No existing user
 * at all is a brand-new signup, exactly like POST /auth/register, with
 * email_verified_at set immediately when the provider vouches for it
 * (never asked to click a confirmation link for an email a real IdP just
 * proved they control).
 */
export async function resolveOAuthUser(
  q: Querier, provider: OAuthProvider, identity: OAuthIdentity,
): Promise<ResolvedOAuthUser> {
  const existingIdentity = await q.one<{ user_id: string }>(
    `SELECT user_id FROM oauth_identities WHERE provider = $1 AND provider_user_id = $2`,
    [provider, identity.providerUserId],
  );
  if (existingIdentity) return { userId: existingIdentity.user_id, isNewUser: false };

  const existingUser = await q.one<{ id: string; email_verified_at: Date | null }>(
    `SELECT id, email_verified_at FROM users WHERE email = $1 AND deleted_at IS NULL`,
    [identity.email],
  );

  let userId: string;
  let isNewUser = false;
  if (existingUser) {
    if (!existingUser.email_verified_at && !identity.emailVerified) {
      throw new Error('email_not_verified');
    }
    userId = existingUser.id;
    if (!existingUser.email_verified_at) {
      await q.exec(`UPDATE users SET email_verified_at = now() WHERE id = $1`, [userId]);
    }
  } else {
    const created = await q.one<{ id: string }>(
      `INSERT INTO users (email, password_hash, full_name, email_verified_at)
       VALUES ($1, NULL, $2, $3) RETURNING id`,
      [identity.email, identity.name?.trim() || identity.email, identity.emailVerified ? new Date() : null],
    );
    userId = created!.id;
    isNewUser = true;
  }

  await q.exec(
    `INSERT INTO oauth_identities (user_id, provider, provider_user_id, email_at_link)
     VALUES ($1,$2,$3,$4)`,
    [userId, provider, identity.providerUserId, identity.email],
  );
  return { userId, isNewUser };
}
