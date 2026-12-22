import type { Metadata } from 'next';
import { MarketingHeader } from '@/components/MarketingHeader';
import { MarketingFooter } from '@/components/MarketingFooter';
import { MarketingCtaBand } from '@/components/MarketingCtaBand';
import { BreadcrumbJsonLd, FaqJsonLd } from '@/components/JsonLd';
import { getPaymentGateEnabled } from '@/lib/session';
import { SITE_URL, SITE_NAME } from '@/lib/siteFacts';

const PATH = '/faq';
const TITLE = 'Frequently asked questions';
const DESCRIPTION = 'Short, direct answers about Venturelyx: the trial, AI, modules, pricing, and data.';

export const metadata: Metadata = {
  title: `${TITLE} — ${SITE_NAME}`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}${PATH}` },
  openGraph: { title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION, url: `${SITE_URL}${PATH}`, type: 'website' },
  twitter: { card: 'summary_large_image', title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION },
};

const FAQ_BASE = [
  { q: 'Do I need a website already?', a: 'Yes, today — ScaleSEO and Grow both work against a site you already have. Build, a from-scratch website builder, is coming soon.' },
  { q: 'How does the free trial work?', a: 'Signing up for the self-service Platform plan starts a 7-day free trial. A card is required at signup and is charged automatically on day 8 unless you cancel first, from Settings, any time.' },
  { q: 'Will AI publish or send anything without me?', a: 'No. Every AI-drafted page, review reply, follow-up, or outreach email sits as a draft until a person personally approves it. There is no automated texting or calling anywhere in Venturelyx.' },
  { q: 'What does ScaleSEO actually check?', a: 'It crawls your live site and scores technical health, content, local SEO signals, and performance into one Health score, with a page-by-page breakdown of what’s broken and who can fix it.' },
  { q: 'Is Grow’s email sending compliant?', a: 'Every campaign includes a real one-click unsubscribe link honored immediately, and sending is paced with mailbox warmup rather than blasting a new domain’s full volume on day one.' },
  { q: 'Does LeadSource guess contact information?', a: 'No. Every email or phone number LeadSource shows came from the state’s own public filing record. The only thing it guesses is an industry label, always marked "(guessed)."' },
  { q: 'Can I export or delete my data?', a: 'Yes, any time, from Settings. It’s your data, not ours to hold onto.' },
  { q: 'Can I cancel any time?', a: 'Yes. Cancellation is self-service from Settings — no contract, no retention call.' },
  { q: 'Where is Venturelyx available?', a: 'The platform works for any local service business across the United States. LeadSource, specifically, covers a growing list of states — see the LeadSource feature page for exactly which ones are live today.' },
];

export default async function FaqPage() {
  const showPricing = await getPaymentGateEnabled();
  const pricingFaq = showPricing
    ? { q: 'What does it cost?', a: 'Platform starts self-service; Growth Partner, Launch & Growth, and Founding Business are white-glove engagements starting from a free Growth Scan. See the Pricing section on the homepage for current rates.' }
    : { q: 'What does it cost?', a: 'We’re finalizing pricing as we roll out. Join the waitlist on the homepage and we’ll reach out the moment it’s ready.' };
  const faq = [...FAQ_BASE, pricingFaq];

  return (
    <div className="min-h-screen bg-background text-foreground">
      <BreadcrumbJsonLd items={[{ name: 'Home', url: SITE_URL }, { name: TITLE, url: `${SITE_URL}${PATH}` }]} />
      <FaqJsonLd items={faq} />
      <MarketingHeader />

      <section className="border-b border-border bg-surface/50">
        <div className="mx-auto max-w-3xl px-6 py-16 sm:py-20">
          <p className="font-display text-sm font-semibold uppercase tracking-wide text-primary">Questions</p>
          <h1 className="mt-2 font-display text-3xl font-bold leading-tight tracking-tight sm:text-5xl">{TITLE}</h1>
          <p className="mt-5 text-base leading-relaxed text-muted-foreground sm:text-lg">{DESCRIPTION}</p>
        </div>
      </section>

      <main className="mx-auto max-w-3xl px-6 py-16">
        <div className="flex flex-col gap-3">
          {faq.map((f) => (
            <details key={f.q} className="group rounded-xl border border-border bg-surface p-5 shadow-sm">
              <summary className="cursor-pointer list-none font-display font-semibold tracking-tight marker:content-none">
                {f.q}
              </summary>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{f.a}</p>
            </details>
          ))}
        </div>
      </main>

      <MarketingCtaBand
        title="Still have a question?"
        subhead="Start a free trial, or run a free Growth Scan with no obligation."
        ctaLabel="Get your free Growth Scan"
        ctaHref="/growth-scan"
      />
      <MarketingFooter />
    </div>
  );
}
