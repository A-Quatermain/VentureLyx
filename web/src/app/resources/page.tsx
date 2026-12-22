import Link from 'next/link';
import type { Metadata } from 'next';
import { MarketingHeader } from '@/components/MarketingHeader';
import { MarketingFooter } from '@/components/MarketingFooter';
import { BreadcrumbJsonLd } from '@/components/JsonLd';
import { INTERNAL_API_BASE } from '@/lib/config';
import { SITE_URL } from '@/lib/siteFacts';
import type { HelpArticleMeta } from '@/lib/types';

// Same reasoning as app/sitemap.ts: INTERNAL_API_BASE is runtime-only and
// unset during the Docker build, so without this, Next statically
// generates this page once at build time and bakes in an empty article
// list permanently.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Help Center — Venturelyx',
  description: 'Plain-English answers on getting started, every Venturelyx module, and frequently asked questions.',
  alternates: { canonical: `${SITE_URL}/resources` },
  openGraph: {
    title: 'Help Center — Venturelyx',
    description: 'Plain-English answers on getting started, every Venturelyx module, and frequently asked questions.',
    url: `${SITE_URL}/resources`,
    type: 'website',
  },
};

const SECTION_LABELS: Record<string, string> = {
  'getting-started': 'Getting started',
  modules: 'Modules',
  faq: 'FAQ',
};
const SECTION_ORDER = ['getting-started', 'modules', 'faq'];

async function fetchArticles(): Promise<HelpArticleMeta[]> {
  if (!INTERNAL_API_BASE) return [];
  const res = await fetch(`${INTERNAL_API_BASE}/public/help`, { next: { revalidate: 3600 } });
  if (!res.ok) return [];
  return res.json() as Promise<HelpArticleMeta[]>;
}

export default async function ResourcesIndexPage() {
  const articles = await fetchArticles();
  const bySection = SECTION_ORDER.map((section) => ({
    section,
    label: SECTION_LABELS[section] ?? section,
    items: articles.filter((a) => a.section === section),
  })).filter((g) => g.items.length > 0);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <BreadcrumbJsonLd items={[{ name: 'Home', url: SITE_URL }, { name: 'Help Center', url: `${SITE_URL}/resources` }]} />
      <MarketingHeader />
      <main className="mx-auto max-w-5xl px-6 py-16">
        <p className="font-display text-sm font-semibold uppercase tracking-wide text-primary">Help Center</p>
        <h1 className="mt-2 font-display text-3xl font-bold tracking-tight sm:text-4xl">
          How Venturelyx works, in plain English
        </h1>
        <p className="mt-3 max-w-2xl text-muted-foreground">
          The same articles our customers use inside the app — getting started, what every module does, and
          direct answers to common questions.
        </p>

        <div className="mt-12 flex flex-col gap-12">
          {bySection.map((group) => (
            <section key={group.section}>
              <h2 className="font-display text-xl font-bold tracking-tight">{group.label}</h2>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {group.items.map((a) => (
                  <Link
                    key={a.slug}
                    href={`/resources/${a.slug}`}
                    className="rounded-xl border border-border bg-surface p-5 shadow-sm transition hover:border-primary/40"
                  >
                    <div className="font-display font-bold tracking-tight">{a.title}</div>
                    <p className="mt-1 text-sm text-muted-foreground">{a.summary}</p>
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </div>
      </main>
      <MarketingFooter />
    </div>
  );
}
