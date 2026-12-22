import type { Metadata } from 'next';
import { MarketingContentPage } from '@/components/MarketingContentPage';
import { FaqJsonLd } from '@/components/JsonLd';
import { SITE_URL, SITE_NAME } from '@/lib/siteFacts';

const PATH = '/features/leadsource';
const TITLE = 'LeadSource';
const DESCRIPTION =
  'Find businesses that just registered with the State of Florida in your area and reach out before anyone else does — real public filing data only, never a guessed contact.';

export const metadata: Metadata = {
  title: `${TITLE} — ${SITE_NAME}`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}${PATH}` },
  openGraph: { title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION, url: `${SITE_URL}${PATH}`, type: 'article' },
  twitter: { card: 'summary_large_image', title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION },
};

const FEATURES = [
  { title: 'Real Sunbiz filings', copy: 'New corporations, LLCs, and fictitious name (DBA) registrations — business name, legal structure, principal address, and filing date, straight from Florida’s public record.' },
  { title: 'Never a guessed email', copy: 'If a lead shows an email or phone, it came from the public filing record itself. The only thing LeadSource guesses is an industry label, and it’s always marked "(guessed)."' },
  { title: 'Filter by county, zip, or plain English', copy: 'Set counties, zip codes, filing type, and how recently a business filed — or just describe what you’re looking for and let AI suggest the filters, with you still clicking Run search.' },
  { title: 'Export to CSV', copy: 'Business name, address, phone, email, legal type, and the guessed industry, clearly labeled — ready for your own outreach.' },
];

const FAQ = [
  {
    q: 'Does LeadSource invent contact information?',
    a: 'No. Every email or phone shown came from the public Sunbiz filing record itself. If a filing didn’t include one, LeadSource doesn’t make one up.',
  },
  {
    q: 'Does LeadSource cover my state?',
    a: 'Today, LeadSource covers Florida only. If your service area is outside Florida, the Search tab tells you so.',
  },
];

export default function LeadSourcePage() {
  return (
    <MarketingContentPage
      path={PATH}
      crumbLabel={TITLE}
      eyebrow="Feature"
      title="Reach new Florida businesses before anyone else"
      subhead="LeadSource finds businesses that just registered with the State of Florida in the counties or zip codes you pick — real filing data only."
      bandTitle="Start finding new businesses in your area"
      bandSubhead="LeadSource is part of Grow. Start a free trial to try it."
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
