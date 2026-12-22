import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/siteFacts';
import { INTERNAL_API_BASE } from '@/lib/config';
import type { HelpArticleMeta } from '@/lib/types';

// INTERNAL_API_BASE is runtime-only (lib/config.ts) — it's never set
// during the Docker build stage, only via docker-compose at container
// start. Without this, Next statically generates this route once at
// build time, when the help-article fetch below can't run, and bakes in
// an empty article list permanently (ISR's revalidate only re-fires on a
// live request after the window expires — it doesn't fix a build-time
// miss on its own). Forcing dynamic makes every request fetch live.
export const dynamic = 'force-dynamic';

const STATIC_PAGES = [
  { path: '/', priority: 1.0 },
  { path: '/what-is-venturelyx', priority: 0.9 },
  { path: '/features/speed-to-lead', priority: 0.8 },
  { path: '/features/google-reviews', priority: 0.8 },
  { path: '/features/growth-scan', priority: 0.8 },
  { path: '/features/approval-inbox', priority: 0.8 },
  { path: '/features/leadsource', priority: 0.8 },
  { path: '/features/grow', priority: 0.8 },
  { path: '/industries/hvac', priority: 0.7 },
  { path: '/industries/pools', priority: 0.7 },
  { path: '/industries/outdoor-living', priority: 0.7 },
  { path: '/industries/home-services', priority: 0.7 },
  { path: '/faq', priority: 0.7 },
  { path: '/growth-scan', priority: 0.6 },
  { path: '/resources', priority: 0.5 },
  { path: '/terms', priority: 0.3 },
  { path: '/privacy', priority: 0.3 },
];

async function publicHelpSlugs(): Promise<string[]> {
  if (!INTERNAL_API_BASE) return [];
  try {
    const res = await fetch(`${INTERNAL_API_BASE}/public/help`, { next: { revalidate: 3600 } });
    if (!res.ok) return [];
    const articles = (await res.json()) as HelpArticleMeta[];
    return articles.map((a) => a.slug);
  } catch {
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const slugs = await publicHelpSlugs();
  const now = new Date();
  return [
    ...STATIC_PAGES.map((p) => ({
      url: `${SITE_URL}${p.path}`,
      lastModified: now,
      priority: p.priority,
    })),
    ...slugs.map((slug) => ({
      url: `${SITE_URL}/resources/${slug}`,
      lastModified: now,
      priority: 0.4,
    })),
  ];
}
