import type { Metadata } from 'next';
import { MarketingContentPage } from '@/components/MarketingContentPage';
import { FaqJsonLd } from '@/components/JsonLd';
import { SITE_URL, SITE_NAME } from '@/lib/siteFacts';

const PATH = '/features/speed-to-lead';
const TITLE = 'Speed-to-lead';
const DESCRIPTION =
  'A lead that waits 15 minutes for a reply is far less likely to convert. See how Venturelyx alerts you instantly, can auto-reply, and scores your actual response time.';

export const metadata: Metadata = {
  title: `${TITLE} — ${SITE_NAME}`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}${PATH}` },
  openGraph: { title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION, url: `${SITE_URL}${PATH}`, type: 'article' },
  twitter: { card: 'summary_large_image', title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION },
};

const FEATURES = [
  {
    title: 'Instant owner alert',
    copy: "The moment a new lead comes in from your website or a Growth Scan, you get an email with the lead's name, source, message, and a direct link to open it. On by default.",
  },
  {
    title: 'Auto-reply to the lead',
    copy: 'An optional, short email sent back to the lead right away — from your own edited template, with Reply-To set to you so a reply lands in a real inbox. Off by default; you turn it on.',
  },
  {
    title: 'Text this lead',
    copy: "A button on the lead's page opens your phone's own text app with their number and an editable starter message already in it. You review and send it yourself — Venturelyx never texts on its own.",
  },
  {
    title: 'Lead response score',
    copy: 'One of four components of your Growth Score, measuring how quickly leads actually get a first response over the trailing 30 days — with a Next Best Action nudge when it drops.',
  },
];

const FAQ = [
  {
    q: 'Does the auto-reply send automatically?',
    a: "It's off by default. Once you turn it on and write the template, it sends automatically — but only when the lead has a real email address, hasn't already gotten one in the last 24 hours, and wasn't flagged as spam.",
  },
  {
    q: 'Does Venturelyx text leads automatically?',
    a: "No. The “Text this lead” button opens your own phone's messaging app with a draft already filled in. You review it and tap send yourself, from your own number.",
  },
];

export default function SpeedToLeadPage() {
  return (
    <MarketingContentPage
      path={PATH}
      crumbLabel={TITLE}
      eyebrow="Feature"
      title="Respond to leads before anyone else does"
      subhead="Operate has three ways to speed up your first response, plus a score on your Command Center that tracks how you're actually doing."
      bandTitle="See your own response time"
      bandSubhead="Run a free Growth Scan or start a free trial to see Speed-to-lead on your own leads."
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
