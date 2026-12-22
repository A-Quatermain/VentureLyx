import type { Metadata } from 'next';
import { MarketingContentPage } from '@/components/MarketingContentPage';
import { FaqJsonLd } from '@/components/JsonLd';
import { SITE_URL, SITE_NAME } from '@/lib/siteFacts';

const PATH = '/features/approval-inbox';
const TITLE = 'Approval Inbox';
const DESCRIPTION =
  'Every night, Venturelyx checks your account for leads waiting, jobs with no review request, quiet deals, and unanswered reviews — and drafts the fix for each one. You approve before anything sends.';

export const metadata: Metadata = {
  title: `${TITLE} — ${SITE_NAME}`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}${PATH}` },
  openGraph: { title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION, url: `${SITE_URL}${PATH}`, type: 'article' },
  twitter: { card: 'summary_large_image', title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION },
};

const CHECKS = [
  'Leads waiting for a reply — someone replied and nobody’s gotten back to them.',
  'Completed jobs with no review request — a job finished and that customer was never asked.',
  'Reviews without a reply — a review is sitting there with nothing written back.',
  'Deals that have gone quiet — an open deal with no movement in two weeks.',
  'Open Growth Scan fixes — a recommendation already found, waiting to be acted on.',
];

const ACTIONS = [
  { title: 'Approve', copy: 'For an email, this sends it right away. For a text, it opens your own phone’s Messages app with the draft filled in — you tap send yourself.' },
  { title: 'Edit', copy: 'Change the draft before you approve it. Saving an edit doesn’t send anything by itself.' },
  { title: 'Reject', copy: 'Dismiss it. Nothing about the underlying lead, deal, or review changes.' },
  { title: 'Snooze', copy: 'Come back to it in 3 days instead.' },
];

const FAQ = [
  {
    q: 'Does the Approval Inbox send anything automatically?',
    a: 'No. Every action is a draft. Approving an email sends it; approving a text opens your own phone with the draft already filled in, and you send it yourself. Nothing reaches a real customer without you clicking Approve first.',
  },
  {
    q: 'Is Build available today?',
    a: 'Build, the module the Approval Inbox is part of, is currently in beta — open to early-access businesses now, with everyone else coming soon.',
  },
];

export default function ApprovalInboxPage() {
  return (
    <MarketingContentPage
      path={PATH}
      crumbLabel={TITLE}
      eyebrow="Feature — beta"
      title="One inbox for everything worth doing today"
      subhead="Every night, Venturelyx checks five things across your account and drafts the action for each one. Nothing goes out until you approve it."
      bandTitle="See what's waiting in your account"
      bandSubhead="Approval Inbox is part of Build, in beta for early-access businesses."
    >
      <FaqJsonLd items={FAQ} />
      <section>
        <h2 className="font-display text-xl font-bold tracking-tight">What it checks, every night</h2>
        <ul className="mt-4 flex flex-col gap-3">
          {CHECKS.map((c) => (
            <li key={c} className="rounded-xl border border-border bg-surface p-5 text-sm leading-relaxed text-muted-foreground shadow-sm">
              {c}
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-12">
        <h2 className="font-display text-xl font-bold tracking-tight">What you can do with each one</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {ACTIONS.map((a) => (
            <div key={a.title} className="rounded-xl border border-border bg-surface p-5 shadow-sm">
              <h3 className="font-display font-bold tracking-tight">{a.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{a.copy}</p>
            </div>
          ))}
        </div>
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
