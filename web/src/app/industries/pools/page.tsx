import type { Metadata } from 'next';
import { MarketingContentPage } from '@/components/MarketingContentPage';
import { SITE_URL, SITE_NAME, BASED_IN } from '@/lib/siteFacts';

const PATH = '/industries/pools';
const TITLE = 'Pools';
const DESCRIPTION =
  `Venturelyx for pool service and pool builders in ${BASED_IN}: the real crawl that took one pool company from 1 indexed page to 15, plus speed-to-lead and review tools built for recurring and project work.`;

export const metadata: Metadata = {
  title: `Venturelyx for pool companies`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}${PATH}` },
  openGraph: { title: `Venturelyx for pool companies`, description: DESCRIPTION, url: `${SITE_URL}${PATH}`, type: 'article' },
  twitter: { card: 'summary_large_image', title: `Venturelyx for pool companies`, description: DESCRIPTION },
};

const POINTS = [
  {
    title: 'Recurring maintenance and one-time builds, one pipeline',
    copy: 'Operate tracks weekly service routes and big-ticket renovation or new-build leads side by side — your service catalog, your open jobs, and who owes you money, all in one place.',
  },
  {
    title: 'Be visible for every city you actually service',
    copy: 'Pool companies often serve a dozen towns from one shop — ScaleSEO maps which services have no page for which city you serve, and flags exactly what’s keeping those pages out of search.',
  },
  {
    title: 'Reviews matter more for a backyard-sized purchase',
    copy: 'A pool build or resurfacing job is a big decision made on trust. Ask every customer for a Google review right after the job’s marked complete, and reply to what comes in with an AI draft you approve.',
  },
];

export default function PoolsIndustryPage() {
  return (
    <MarketingContentPage
      path={PATH}
      crumbLabel={TITLE}
      eyebrow="For pool companies"
      title="The crawl that found 14 invisible pages for one pool company"
      subhead="Venturelyx is built around how pool businesses actually work: recurring service routes and high-ticket builds, both competing for the same local search results."
      bandTitle="See your own site's score"
      bandSubhead="Run a free Growth Scan, or start a free trial."
    >
      <section className="rounded-2xl border border-border bg-surface p-6 shadow-sm sm:p-10">
        <p className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Real customer, real numbers</p>
        <h2 className="mt-2 font-display text-xl font-bold tracking-tight sm:text-2xl">N&amp;P Pools &mdash; South Florida pool service</h2>
        <div className="mt-6 grid gap-6 sm:grid-cols-3">
          <div>
            <div className="font-mono text-3xl font-bold tabular-nums text-primary">1 &rarr; 15</div>
            <p className="mt-1 text-sm text-muted-foreground">pages search engines could see</p>
          </div>
          <div>
            <div className="font-mono text-3xl font-bold tabular-nums">74 &rarr; 90</div>
            <p className="mt-1 text-sm text-muted-foreground">health score, zero critical issues</p>
          </div>
          <div>
            <div className="font-mono text-3xl font-bold tabular-nums">36</div>
            <p className="mt-1 text-sm text-muted-foreground">more service-and-city pages identified as worth building</p>
          </div>
        </div>
        <p className="mt-6 text-sm leading-relaxed text-muted-foreground">
          After a platform migration, search crawlers could see exactly one page of N&amp;P Pools&rsquo; site &mdash;
          every city and service page was effectively invisible. The first scan flagged it immediately.
        </p>
      </section>

      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        {POINTS.map((p) => (
          <div key={p.title} className="rounded-xl border border-border bg-surface p-6 shadow-sm">
            <h3 className="font-display font-bold tracking-tight">{p.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{p.copy}</p>
          </div>
        ))}
      </div>
    </MarketingContentPage>
  );
}
