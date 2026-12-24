/**
 * First-touch UTM attribution — captured by app/layout.tsx's inline
 * script on the very first page load that carries any utm_* param
 * (never overwritten after that), read once at actual signup time
 * (app/onboarding/page.tsx's POST /orgs call).
 */
const STORAGE_KEY = 'vx_attribution';

export interface StoredAttribution {
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
}

export function getStoredAttribution(): StoredAttribution | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredAttribution) : null;
  } catch {
    return null;
  }
}
