import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/siteFacts';

// Paths with zero public/SEO value: the authenticated app (served at these
// same paths on both venturelyx.com and app.venturelyx.com — see
// infra/caddy/Caddyfile), staff admin, and token/account-recovery flows
// nobody should land on from a search result. growth-scan/<id> result pages
// get the same treatment per the SEO task's explicit instruction; the bare
// /growth-scan entry page is deliberately NOT in this list.
const DISALLOW = [
  '/admin', '/home', '/build', '/grow', '/operate', '/reviews', '/scaleseo',
  '/source', '/ai-team', '/settings', '/help',
  '/onboarding', '/invite', '/intake', '/pricing-review',
  '/mfa', '/verify-email', '/reset-password', '/forgot-password',
  '/growth-scan/',
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: '*', allow: '/', disallow: DISALLOW },
      // Named explicitly, not just left to the '*' rule above, per the
      // SEO/AI-search task: these should be unambiguously allowed on
      // public marketing pages — note Cloudflare's own edge-managed
      // robots.txt may currently override this; see the deploy report.
      { userAgent: 'GPTBot', allow: '/', disallow: DISALLOW },
      { userAgent: 'ClaudeBot', allow: '/', disallow: DISALLOW },
      { userAgent: 'PerplexityBot', allow: '/', disallow: DISALLOW },
      { userAgent: 'Google-Extended', allow: '/', disallow: DISALLOW },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
