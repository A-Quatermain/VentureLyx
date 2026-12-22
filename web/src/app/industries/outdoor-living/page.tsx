import type { Metadata } from 'next';
import { MarketingContentPage } from '@/components/MarketingContentPage';
import { SITE_URL, SITE_NAME, BASED_IN } from '@/lib/siteFacts';

const PATH = '/industries/outdoor-living';
const TITLE = 'Outdoor living';
const DESCRIPTION =
  `Venturelyx for pavers, landscaping, and outdoor living companies in ${BASED_IN}: find out why your best project photos aren't bringing in leads, and respond to quote requests before a competitor does.`;

export const metadata: Metadata = {
  title: `Venturelyx for outdoor living companies`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}${PATH}` },
  openGraph: { title: `Venturelyx for outdoor living companies`, description: DESCRIPTION, url: `${SITE_URL}${PATH}`, type: 'article' },
  twitter: { card: 'summary_large_image', title: `Venturelyx for outdoor living companies`, description: DESCRIPTION },
};

const POINTS = [
  {
    title: 'A quote request is a big-ticket lead — treat it like one',
    copy: 'Pavers, pool decks, and outdoor kitchens are high-consideration purchases. An instant owner alert the moment a quote request comes in, plus an optional auto-reply, keeps you first in line while the homeowner is still comparing.',
  },
  {
    title: 'Your best work only helps if people can find it',
    copy: 'A free Growth Scan checks whether your site’s project pages are actually indexable, have real titles and descriptions, and load fast enough that a visitor sticks around to look at the photos.',
  },
  {
    title: 'Every completed project, a review ask',
    copy: 'The moment a job’s marked complete, Venturelyx prompts you to ask for a Google review by email or text — building the social proof a big outdoor project needs before someone hires you.',
  },
  {
    title: 'One pipeline from estimate to final invoice',
    copy: 'Track every project through Operate, from first contact to the final payment, with your service catalog and pricing in one place.',
  },
];

export default function OutdoorLivingIndustryPage() {
  return (
    <MarketingContentPage
      path={PATH}
      crumbLabel={TITLE}
      eyebrow="For outdoor living companies"
      title="Built for how outdoor living projects actually get sold"
      subhead="Pavers, landscaping, pool decks, and outdoor kitchens are big decisions won on speed, trust, and visible proof of your work. Venturelyx is built around all three."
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
