/**
 * Venturelyx :: Sign in with Google / Microsoft — HTTP side. See
 * lib/oauth.ts's header for what "code only" means here and the exact
 * redirect URIs/scopes to register once real provider apps exist.
 *
 * Pre-auth, like routes/auth.ts's login/register: no requireAuth hook on
 * this file. /start and /callback are top-level browser navigations
 * (redirects), not XHR — there is no JSON response to branch on the way
 * routes/auth.ts's login does, so success/failure both end in a redirect,
 * and the web app's /sign-in/oauth-complete page re-derives mfaRequired/
 * needsOrgChoice itself from GET /auth/me, exactly the way a normal
 * password sign-in's own client-side code already does after that call
 * returns.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withPlatform } from '../lib/db.js';
import {
  SESSION_COOKIE, SESSION_TTL_DAYS, audit, hashToken, newSessionToken, sessionCookieOptions,
} from '../lib/auth.js';
import {
  OAUTH_PROVIDERS, type OAuthProvider, isProviderConfigured, generatePkce, newOAuthState,
  buildAuthorizeUrl, completeOAuthExchange, resolveOAuthUser,
} from '../lib/oauth.js';
import { HttpError, isSignupsPaused } from '../plugins/context.js';

const PUBLIC_API_BASE_URL = process.env.PUBLIC_API_BASE_URL ?? 'https://api.venturelyx.com/v1';
const APP_BASE_URL = process.env.APP_BASE_URL ?? 'https://app.venturelyx.com';
const OAUTH_COOKIE = 'vx_oauth';
const OAUTH_COOKIE_TTL_SECONDS = 10 * 60;

function isProvider(v: string): v is OAuthProvider {
  return (OAUTH_PROVIDERS as string[]).includes(v);
}

function redirectUriFor(provider: OAuthProvider): string {
  return `${PUBLIC_API_BASE_URL.replace(/\/$/, '')}/auth/oauth/${provider}/callback`;
}

// Secure/sameSite/domain rules mirror sessionCookieOptions() exactly (a
// cookie set on a response from api.venturelyx.com during /start needs
// the same Secure-over-HTTPS and Domain scoping the session cookie
// does) — httpOnly and a short maxAge are this cookie's own, since it
// only has to outlive a single consent-screen round trip, never a login
// session.
function oauthCookieOptions() {
  const base = sessionCookieOptions();
  return { ...base, maxAge: OAUTH_COOKIE_TTL_SECONDS };
}

export default async function oauthRoutes(app: FastifyInstance) {
  // Lets the sign-in page show only the buttons that actually work —
  // never a dead "Continue with Google" when no app is configured yet.
  app.get('/auth/oauth/providers', async () => ({
    google: isProviderConfigured('google'),
    microsoft: isProviderConfigured('microsoft'),
  }));

  app.get('/auth/oauth/:provider/start', {
    config: { rateLimit: { max: 20, timeWindow: '5 minutes' } },
  }, async (req, reply) => {
    const { provider } = req.params as { provider: string };
    if (!isProvider(provider) || !isProviderConfigured(provider)) {
      throw new HttpError(404, 'Not found', 'not_found');
    }
    // isSignupsPaused() isn't checked here — /start has no way yet to
    // tell "a returning user with this identity already linked" apart
    // from "someone about to create a brand-new account," and a signup
    // pause must never block the former (same spirit as /auth/login,
    // which never gates existing accounts on this flag). The callback
    // below checks it instead, once the provider's identity is actually
    // known, and only acts on it for a genuinely new account.

    const state = newOAuthState();
    const { codeVerifier, codeChallenge } = generatePkce();
    const redirectUri = redirectUriFor(provider);
    const authorizeUrl = buildAuthorizeUrl(provider, { state, codeChallenge, redirectUri });
    if (!authorizeUrl) throw new HttpError(404, 'Not found', 'not_found');

    reply.setCookie(OAUTH_COOKIE, JSON.stringify({ provider, state, codeVerifier }), oauthCookieOptions());
    reply.redirect(authorizeUrl, 302);
  });

  app.get('/auth/oauth/:provider/callback', async (req, reply) => {
    const { provider } = req.params as { provider: string };
    const fail = (reason: string) => {
      reply.clearCookie(OAUTH_COOKIE, { path: '/' });
      reply.redirect(`${APP_BASE_URL}/sign-in?oauth_error=${encodeURIComponent(reason)}`, 302);
    };

    if (!isProvider(provider) || !isProviderConfigured(provider)) {
      return fail('not_available');
    }

    const query = z.object({
      code: z.string().optional(),
      state: z.string().optional(),
      error: z.string().optional(),
    }).parse(req.query);

    if (query.error) return fail(query.error);
    if (!query.code || !query.state) return fail('missing_params');

    const raw = req.cookies?.[OAUTH_COOKIE];
    reply.clearCookie(OAUTH_COOKIE, { path: '/' });
    if (!raw) return fail('expired');

    let saved: { provider: string; state: string; codeVerifier: string };
    try {
      saved = JSON.parse(raw);
    } catch {
      return fail('expired');
    }
    // Both checks matter: state must match (CSRF — this browser is the
    // one that actually started this flow) and provider must match (a
    // half-finished Google attempt can't be replayed against Microsoft's
    // callback with a state that happens to still be sitting in the
    // cookie from an abandoned first try).
    if (saved.provider !== provider || saved.state !== query.state) return fail('state_mismatch');

    let identity;
    try {
      identity = await completeOAuthExchange(provider, query.code, saved.codeVerifier, redirectUriFor(provider));
    } catch (err) {
      req.log.error({ err, provider }, 'oauth token exchange/verification failed');
      return fail('exchange_failed');
    }

    let result;
    try {
      result = await withPlatform((q) => resolveOAuthUser(q, provider, identity));
    } catch (err) {
      if (err instanceof Error && err.message === 'email_not_verified') {
        return fail('email_not_verified');
      }
      req.log.error({ err, provider }, 'oauth account resolution failed');
      return fail('server_error');
    }

    if (result.isNewUser && await isSignupsPaused()) {
      // Undo the just-created account rather than leaving an orphaned
      // user with no way to ever sign in (signups being paused means no
      // new accounts, full stop — this flow created one before it had a
      // way to know that, so it's removed again immediately).
      await withPlatform((q) => q.exec(`DELETE FROM users WHERE id = $1`, [result.userId]));
      return fail('signups_paused');
    }

    const token = newSessionToken();
    // mfaRequired/needsOrgChoice aren't threaded through this redirect at
    // all — /sign-in/oauth-complete re-derives both from GET /auth/me,
    // the same call the plain password sign-in page's own client-side
    // code already makes after a successful login.
    await withPlatform(async (q) => {
      const user = await q.one<{ totp_enabled_at: Date | null }>(
        `SELECT totp_enabled_at FROM users WHERE id = $1`, [result.userId],
      );
      const needsMfa = user?.totp_enabled_at != null;

      const orgs = await q.rows<{ org_id: string }>(
        `SELECT org_id FROM memberships WHERE user_id = $1 ORDER BY created_at LIMIT 2`,
        [result.userId],
      );
      const soleOrg = orgs.length === 1 ? orgs[0]!.org_id : null;

      await q.exec(
        `INSERT INTO sessions (user_id, org_id, token_hash, ip, user_agent, mfa_satisfied, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6, now() + ($7 || ' days')::interval)`,
        [
          result.userId, soleOrg, hashToken(token), req.ip,
          req.headers['user-agent']?.slice(0, 400) ?? null, !needsMfa, SESSION_TTL_DAYS,
        ],
      );
      await q.exec(`UPDATE users SET last_login_at = now() WHERE id = $1`, [result.userId]);
      await audit(q, {
        orgId: soleOrg, actorUser: result.userId,
        action: result.isNewUser ? `auth.oauth_signup.${provider}` : `auth.oauth_login.${provider}`,
        ip: req.ip,
      });
    });

    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    reply.setCookie(SESSION_COOKIE, token, sessionCookieOptions());
    reply.redirect(`${APP_BASE_URL}/sign-in/oauth-complete`, 302);
  });
}
