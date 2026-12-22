import type { Metadata } from 'next';
import { MarketingContentPage } from '@/components/MarketingContentPage';
import { SITE_URL, SITE_NAME, BASED_IN } from '@/lib/siteFacts';

const PATH = '/industries/home-services';
const TITLE = 'Home services';
const DESCRIPTION =
  `Venturelyx for home service businesses in ${BASED_IN} — plumbing, electrical, roofing, cleaning, and more: respond to leads first, show up in local search, and turn jobs into reviews.`;

export const metadata: Metadata = {
  title: `Venturelyx for home service businesses`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}${PATH}` },
  openGraph: { title: `Venturelyx for home service businesses`, description: DESCRIPTION, url: `${SITE_URL}${PATH}`, type: 'article' },
  twitter: { card: 'summary_large_image', title: `Venturelyx for home service businesses`, description: DESCRIPTION },
};

const POINTS = [
  {
    title: 'The fastest reply usually gets the job',
    copy: 'Across plumbing, electrical, roofing, and cleaning, a homeowner is almost always comparing more than one company at the same moment. Instant owner alerts and an optional auto-reply mean you’re first to respond, not the fourth call back.',
  },
  {
    title: 'Local search is where the job starts',
    copy: 'A free Growth Scan shows exactly what’s keeping your site out of "near me" search results — missing pages for services or cities you actually cover, broken technical SEO, and thin content.',
  },
  {
    title: 'Reviews compound — Venturelyx makes asking automatic',
    copy: 'The moment a job’s marked complete, you’re prompted to ask for a Google review by email or text, every time, for every customer — then reply to what comes back with an AI draft you approve.',
  },
  {
    title: 'New businesses in your area, found for you',
    copy: 'LeadSource finds newly-registered Florida businesses and property managers worth reaching out to — real public filing data, never a guessed contact.',
  },
];

export default function HomeServicesIndustryPage() {
  return (
    <MarketingContentPage
      path={PATH}
      crumbLabel={TITLE}
      eyebrow="For home service businesses"
      title="Built for how home service jobs actually get won"
      subhead="Plumbing, electrical, roofing, cleaning — whatever the trade, the job usually goes to whoever answers first and shows up best in search. Venturelyx is built around both."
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
