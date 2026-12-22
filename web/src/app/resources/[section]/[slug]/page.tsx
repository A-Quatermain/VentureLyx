import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { ArrowLeft } from '@phosphor-icons/react/ssr';
import { MarketingHeader } from '@/components/MarketingHeader';
import { MarketingFooter } from '@/components/MarketingFooter';
import { PublicHelpArticleBody } from '@/components/PublicHelpArticleBody';
import { BreadcrumbJsonLd } from '@/components/JsonLd';
import { INTERNAL_API_BASE } from '@/lib/config';
import { SITE_URL } from '@/lib/siteFacts';
import type { HelpArticle } from '@/lib/types';

async function fetchArticle(section: string, slug: string): Promise<HelpArticle | null> {
  if (!INTERNAL_API_BASE) return null;
  const res = await fetch(`${INTERNAL_API_BASE}/public/help/${section}/${slug}`, { next: { revalidate: 3600 } });
  if (!res.ok) return null;
  return res.json() as Promise<HelpArticle>;
}

type Params = Promise<{ section: string; slug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { section, slug } = await params;
  const article = await fetchArticle(section, slug);
  if (!article) return {};
  const url = `${SITE_URL}/resources/${article.slug}`;
  return {
    title: `${article.title} — Venturelyx Help Center`,
    description: article.summary,
    alternates: { canonical: url },
    openGraph: { title: article.title, description: article.summary, url, type: 'article' },
    twitter: { card: 'summary', title: article.title, description: article.summary },
  };
}

export default async function PublicHelpArticlePage({ params }: { params: Params }) {
  const { section, slug } = await params;
  const article = await fetchArticle(section, slug);
  if (!article) notFound();

  return (
    <div className="min-h-screen bg-background text-foreground">
      <BreadcrumbJsonLd
        items={[
          { name: 'Home', url: SITE_URL },
          { name: 'Help Center', url: `${SITE_URL}/resources` },
          { name: article.title, url: `${SITE_URL}/resources/${article.slug}` },
        ]}
      />
      <MarketingHeader />
      <main className="mx-auto max-w-2xl px-6 py-16">
        <Link href="/resources" className="mb-6 inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
          <ArrowLeft size={14} weight="bold" /> Help Center
        </Link>
        {/* No separate <h1> here — every article's markdown body opens
            with its own "# Title" line (PublicHelpArticleBody renders
            markdown h1 as a real <h1>), so adding one here would put two
            H1s on the page. */}
        <PublicHelpArticleBody body={article.body} />
      </main>
      <MarketingFooter />
    </div>
  );
}
