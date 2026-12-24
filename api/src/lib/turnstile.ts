/**
 * Venturelyx :: Cloudflare Turnstile verification — platform-level,
 * env-gated like Part 4's OAuth sign-in ("code only" until the user
 * creates a real Turnstile widget and sets both keys; dormant
 * everywhere until then). One platform widget for every org's hosted
 * forms and embeds, not a per-org key — turnstile_enabled on a
 * lead_forms row means "use the platform widget on this form," not
 * "this org has its own Cloudflare account."
 */
const SITE_KEY = process.env.TURNSTILE_SITE_KEY;
const SECRET_KEY = process.env.TURNSTILE_SECRET_KEY;

export function isTurnstileConfigured(): boolean {
  return !!SITE_KEY && !!SECRET_KEY;
}

export function turnstileSiteKey(): string | null {
  return SITE_KEY ?? null;
}

/** true = passed or Turnstile isn't configured (nothing to check
 *  against) or the form didn't ask for it — honeypot + rate limiting
 *  still apply regardless. false = a real, configured check failed. */
export async function verifyTurnstile(token: string | undefined, remoteIp: string): Promise<boolean> {
  if (!SECRET_KEY) return true;
  if (!token) return false;

  const body = new URLSearchParams({ secret: SECRET_KEY, response: token, remoteip: remoteIp });
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
    });
    const json = (await res.json()) as { success: boolean };
    return json.success === true;
  } catch {
    // A Cloudflare outage must not become "every form on the platform
    // stops accepting submissions" — fail open. The honeypot + rate
    // limit underneath this are the real backstop either way.
    return true;
  }
}
