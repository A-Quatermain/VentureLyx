import type { Metadata } from 'next';
import { MarketingContentPage } from '@/components/MarketingContentPage';
import { FaqJsonLd } from '@/components/JsonLd';
import { SITE_URL, SITE_NAME } from '@/lib/siteFacts';

const PATH = '/features/google-reviews';
const TITLE = 'Google reviews';
const DESCRIPTION =
  'Ask every customer for a Google review right after a job’s done, by email or text, and draft replies with AI. See exactly how Venturelyx’s Reviews module works.';

export const metadata: Metadata = {
  title: `${TITLE} — ${SITE_NAME}`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}${PATH}` },
  openGraph: { title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION, url: `${SITE_URL}${PATH}`, type: 'article' },
  twitter: { card: 'summary_large_image', title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION },
};

const FEATURES = [
  {
    title: 'Ask right after the job',
    copy: 'A prompt to ask for a review shows up the moment you mark a deal Won or a job Complete — or any time from a customer’s own page.',
  },
  {
    title: 'Email or text, your call',
    copy: 'Send a short, personalized email draft yourself, or open your phone’s own Messages app with the ask already filled in. Venturelyx never sends a text on its own.',
  },
  {
    title: 'Every customer, the same ask',
    copy: 'Venturelyx never filters this to only happy-looking customers — Google’s own policy prohibits asking selectively, and this keeps your account clean of that risk.',
  },
  {
    title: 'AI-drafted replies',
    copy: 'Log reviews from Google, Facebook, or Yelp (or add them by hand), see your rating trend, and reply with an AI draft you approve before it goes live.',
  },
];

const FAQ = [
  {
    q: 'Can I only ask customers I think left a good review coming?',
    a: 'No — every customer gets the same ask, every time. Google’s own policy prohibits selectively asking only happy customers, and doing so risks your reviews being removed or suspended.',
  },
  {
    q: 'How often can I ask the same customer?',
    a: 'Once per customer per 90 days, by either email or text. Venturelyx tells you the date they’ll be eligible again instead of letting you ask twice.',
  },
  {
    q: 'Does AI post review replies automatically?',
    a: 'No. AI drafts a reply; you read it and approve it before it goes live, every time.',
  },
];

export default function GoogleReviewsPage() {
  return (
    <MarketingContentPage
      path={PATH}
      crumbLabel={TITLE}
      eyebrow="Feature"
      title="Get more Google reviews, the right way"
      subhead="Ask for a review the moment a job's done, by email or text, then reply to what comes back with an AI-drafted response you approve."
      bandTitle="Start collecting reviews the easy way"
      bandSubhead="Set up your review link and start asking after every job."
    >
      <FaqJsonLd items={FAQ} />
      <div className="grid gap-4 sm:grid-cols-2">
        {FEATURES.map((f) => (
          <div key={f.title} className="rounded-xl border border-border bg-surface p-6 shadow-sm">
            <h3 className="font-display font-bold tracking-tight">{f.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{f.copy}</p>
          </div>
        ))}
      </div>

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
