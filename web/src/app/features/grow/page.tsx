import type { Metadata } from 'next';
import { MarketingContentPage } from '@/components/MarketingContentPage';
import { FaqJsonLd } from '@/components/JsonLd';
import { SITE_URL, SITE_NAME } from '@/lib/siteFacts';

const PATH = '/features/grow';
const TITLE = 'Grow';
const DESCRIPTION =
  'Cold email outreach that protects your sender reputation: mailbox warmup, real email verification, and a circuit breaker that halts sending before it damages your domain.';

export const metadata: Metadata = {
  title: `${TITLE} — ${SITE_NAME}`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}${PATH}` },
  openGraph: { title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION, url: `${SITE_URL}${PATH}`, type: 'article' },
  twitter: { card: 'summary_large_image', title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION },
};

const FEATURES = [
  { title: 'Authenticated sending domains', copy: 'SPF, DKIM, and DMARC checked live against your real DNS — no sending until the records actually match.' },
  { title: 'Mailbox warmup', copy: 'Every new mailbox starts on a rising daily send limit instead of jumping to full volume on day one.' },
  { title: 'Real-time email verification', copy: 'Every contact is checked against a live verification service and your suppression list before anything sends.' },
  { title: 'A circuit breaker that protects your domain', copy: 'If hard-bounce or spam-complaint rates cross a safety threshold, a campaign halts automatically until you review and resume it.' },
  { title: 'LeadSource built in', copy: 'Find brand-new business filings in any covered state and add them straight into a campaign — see the LeadSource feature page for details.' },
  { title: 'Client-facing reports', copy: 'A plain-language summary of every campaign: sends, bounces, pace, replies, unsubscribes, and exactly why it’s slow if it is.' },
];

const FAQ = [
  {
    q: 'Will Grow hurt my domain’s sending reputation?',
    a: 'Grow is built to protect it: gradual mailbox warmup, live SPF/DKIM/DMARC checks, and a circuit breaker that halts a campaign automatically if bounce or complaint rates cross a safety threshold.',
  },
  {
    q: 'Does every contact get verified before sending?',
    a: 'Verification runs automatically on import. Without your own email-verification key, contacts that need the deeper per-mailbox check are marked unverified and held rather than sent to.',
  },
];

export default function GrowPage() {
  return (
    <MarketingContentPage
      path={PATH}
      crumbLabel={TITLE}
      eyebrow="Feature — beta"
      title="Cold email that respects your sender reputation"
      subhead="Grow sends from mailboxes you connect, through domains you authenticate, to contacts you upload — on a schedule designed to protect your domain, not blast it."
      bandTitle="Start your first campaign"
      bandSubhead="Email campaigns are live today; SMS, funnels, and paid ads are coming."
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
