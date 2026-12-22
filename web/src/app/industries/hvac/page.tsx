import type { Metadata } from 'next';
import { MarketingContentPage } from '@/components/MarketingContentPage';
import { SITE_URL, SITE_NAME, BASED_IN } from '@/lib/siteFacts';

const PATH = '/industries/hvac';
const TITLE = 'HVAC';
const DESCRIPTION =
  `Venturelyx for HVAC companies in ${BASED_IN}: respond to no-AC emergency calls first, show up in local search, and turn finished jobs into Google reviews.`;

export const metadata: Metadata = {
  title: `Venturelyx for ${TITLE} companies`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}${PATH}` },
  openGraph: { title: `Venturelyx for ${TITLE} companies`, description: DESCRIPTION, url: `${SITE_URL}${PATH}`, type: 'article' },
  twitter: { card: 'summary_large_image', title: `Venturelyx for ${TITLE} companies`, description: DESCRIPTION },
};

const POINTS = [
  {
    title: 'Whoever calls back first usually wins the job',
    copy: 'A no-AC call in South Florida heat is going to three or four companies at once. Instant owner alerts and an optional auto-reply mean the lead hears back from you before they’ve finished calling the next name on the list.',
  },
  {
    title: 'Show up when someone searches "AC repair near me"',
    copy: 'A free Growth Scan shows exactly what’s keeping your site out of local search results — missing pages, broken technical SEO, thin content — the same crawl that took one South Florida pool company from 1 indexed page to 15.',
  },
  {
    title: 'Every completed job is a review opportunity',
    copy: 'The moment a job’s marked Complete, Venturelyx prompts you to ask for a Google review by email or text — every customer, every time, which is also what keeps you compliant with Google’s own review policies.',
  },
  {
    title: 'One pipeline for service calls, installs, and maintenance plans',
    copy: 'Operate tracks every lead from first call to paid invoice, with your service catalog and pricing in one place — no separate spreadsheet for maintenance agreements.',
  },
];

export default function HvacIndustryPage() {
  return (
    <MarketingContentPage
      path={PATH}
      crumbLabel={TITLE}
      eyebrow="For HVAC companies"
      title="Built for how HVAC actually loses and wins jobs"
      subhead="Emergency calls go to whoever answers first. Maintenance contracts go to whoever shows up in search and has the better reviews. Venturelyx is built around both."
      bandTitle="See it on your own business"
      bandSubhead="Run a free Growth Scan on your site, or start a free trial."
    >
      <div className="grid gap-4 sm:grid-cols-2">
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
