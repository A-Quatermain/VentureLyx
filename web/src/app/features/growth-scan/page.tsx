import type { Metadata } from 'next';
import Link from 'next/link';
import { MarketingContentPage } from '@/components/MarketingContentPage';
import { FaqJsonLd } from '@/components/JsonLd';
import { SITE_URL, SITE_NAME } from '@/lib/siteFacts';

const PATH = '/features/growth-scan';
const TITLE = 'Growth Scan';
const DESCRIPTION =
  'A free, no-obligation crawl of your website: a health score out of 100 and a page-by-page account of what’s broken for search engines.';

export const metadata: Metadata = {
  title: `${TITLE} — ${SITE_NAME}`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}${PATH}` },
  openGraph: { title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION, url: `${SITE_URL}${PATH}`, type: 'article' },
  twitter: { card: 'summary_large_image', title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION },
};

const FAQ = [
  {
    q: 'Is the Growth Scan really free?',
    a: 'Yes. Enter your website and get a health score and findings with no obligation and no card required.',
  },
  {
    q: 'What does it actually check?',
    a: 'A real crawl of your site: technical health (broken links, errors, response time), content (titles, meta descriptions, thin content), local SEO signals, and performance — rolled into one Health score plus subscores.',
  },
  {
    q: 'Is this the same thing as ScaleSEO?',
    a: 'Growth Scan is the free, one-time version of the same crawl engine behind ScaleSEO, Venturelyx’s full paid SEO module (ongoing crawls, rank tracking, competitor tracking, and AI-drafted fixes).',
  },
];

export default function GrowthScanFeaturePage() {
  return (
    <MarketingContentPage
      path={PATH}
      crumbLabel={TITLE}
      eyebrow="Feature"
      title="Find out what's actually broken on your site"
      subhead="A real crawl of your website, a health score out of 100, and a page-by-page account of what's costing you visibility — free, no card required."
      ctaLabel="Get your free Growth Scan"
      ctaHref="/growth-scan"
      bandTitle="See your own score"
      bandSubhead="Takes under a minute. No obligation, no card required."
      bandCtaLabel="Get your free Growth Scan"
      bandCtaHref="/growth-scan"
    >
      <FaqJsonLd items={FAQ} />
      <section className="rounded-2xl border border-border bg-surface p-6 shadow-sm sm:p-10">
        <p className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Real customer, real numbers</p>
        <h2 className="mt-2 font-display text-xl font-bold tracking-tight sm:text-2xl">N&amp;P Pools &mdash; South Florida pool service</h2>
        <div className="mt-6 grid gap-6 sm:grid-cols-2">
          <div>
            <div className="font-mono text-3xl font-bold tabular-nums text-primary">1 &rarr; 15</div>
            <p className="mt-1 text-sm text-muted-foreground">pages search engines could see</p>
          </div>
          <div>
            <div className="font-mono text-3xl font-bold tabular-nums">74 &rarr; 90</div>
            <p className="mt-1 text-sm text-muted-foreground">health score, zero critical issues</p>
          </div>
        </div>
        <p className="mt-6 text-sm leading-relaxed text-muted-foreground">
          After a platform migration, search crawlers could see exactly one page of N&amp;P Pools&rsquo; site.
          The first scan flagged it immediately. See the full story on the{' '}
          <Link href="/#how-it-works" className="font-medium text-primary hover:underline">homepage</Link>.
        </p>
      </section>

      <section className="mt-12">
        <h2 className="font-display text-xl font-bold tracking-tight">Questions</h2>
        <div className="mt-4 flex flex-col gap-3">
          {FAQ.map((f) => (
            <details key={f.q} className="group rounded-xl border border-border bg-surface p-5 shadow-sm">
              <summary className="cursor-pointer list-none font-display font-semibold tracking-tight marker:content-none">
                {f.q}
              </summary>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{f.a}</p>
            </details>
          ))}
        </div>
      </section>
    </MarketingContentPage>
  );
}
