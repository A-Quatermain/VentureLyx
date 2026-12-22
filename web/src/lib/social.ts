/**
 * Venturelyx :: social profile links for the footer block and the
 * Organization JSON-LD `sameAs` array. Empty until the real profile URLs
 * are supplied — the footer and structured data both skip rendering any
 * entry that isn't filled in here, so this is safe to ship empty and fill
 * in later without touching either call site.
 */
export interface SocialLink {
  key: string;
  label: string;
  url: string;
}

export const SOCIAL_LINKS: SocialLink[] = [
  // { key: 'linkedin', label: 'LinkedIn', url: 'https://www.linkedin.com/company/...' },
  // { key: 'facebook', label: 'Facebook', url: 'https://www.facebook.com/...' },
  // { key: 'instagram', label: 'Instagram', url: 'https://www.instagram.com/...' },
  // { key: 'x', label: 'X', url: 'https://x.com/...' },
];
