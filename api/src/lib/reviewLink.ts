/**
 * Venturelyx :: Google review link normalization.
 *
 * An owner pastes one of two things from their Google Business Profile:
 * the "Ask for reviews" share link (several real host shapes — g.page,
 * search.google.com, goo.gl/maps.app.goo.gl short links), or a bare Place
 * ID, which this turns into the canonical write-review URL. Deliberately
 * lenient on URL shape (Google has shipped more than one over the years)
 * but not a free-text field — a non-Google host is rejected so a pasting
 * mistake (e.g. the business's own website) is caught here instead of
 * silently saved.
 */

const ALLOWED_HOST_SUFFIXES = ['google.com', 'g.page', 'goo.gl'];

// A real Google Place ID is longer and uses this character set; this is a
// deliberately loose shape check (not a format Google documents as fixed),
// just enough to distinguish "looks like a Place ID" from "looks like a
// typo" before building a URL out of it.
const PLACE_ID_RE = /^[A-Za-z0-9_-]{10,255}$/;

function isAllowedHost(host: string): boolean {
  const h = host.toLowerCase();
  return ALLOWED_HOST_SUFFIXES.some((suffix) => h === suffix || h.endsWith(`.${suffix}`));
}

export function normalizeGoogleReviewLink(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const input = raw.trim();
  if (!input) return { ok: false, error: 'Paste a review link or Place ID.' };

  if (/^https?:\/\//i.test(input)) {
    let parsed: URL;
    try {
      parsed = new URL(input);
    } catch {
      return { ok: false, error: "That doesn't look like a valid URL." };
    }
    if (parsed.protocol !== 'https:') {
      return { ok: false, error: 'Use the https:// link Google gave you.' };
    }
    if (!isAllowedHost(parsed.hostname)) {
      return { ok: false, error: "That doesn't look like a Google review link. Paste the \"Ask for reviews\" link from your Google Business Profile, or just the Place ID." };
    }
    return { ok: true, url: parsed.toString() };
  }

  if (PLACE_ID_RE.test(input)) {
    return { ok: true, url: `https://search.google.com/local/writereview?placeid=${encodeURIComponent(input)}` };
  }

  return { ok: false, error: "Doesn't look like a Google review link or Place ID." };
}
