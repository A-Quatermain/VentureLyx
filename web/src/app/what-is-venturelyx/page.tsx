import type { Metadata } from 'next';
import Link from 'next/link';
import { MarketingHeader } from '@/components/MarketingHeader';
import { MarketingFooter } from '@/components/MarketingFooter';
import { MarketingCtaBand } from '@/components/MarketingCtaBand';
import { BreadcrumbJsonLd } from '@/components/JsonLd';
import { SITE_URL, SITE_NAME, BASED_IN } from '@/lib/siteFacts';
import { MODULES } from '@/lib/modules';

const PATH = '/what-is-venturelyx';
const TITLE = 'What is Venturelyx?';
const DESCRIPTION =
  'Venturelyx is a growth platform for local service businesses — what it does, who it’s for, its modules, where it’s based, and how the trial works.';

export const metadata: Metadata = {
  title: `${TITLE} — ${SITE_NAME}`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}${PATH}` },
  openGraph: { title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION, url: `${SITE_URL}${PATH}`, type: 'article' },
  twitter: { card: 'summary_large_image', title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION },
};

export default function WhatIsVenturelyxPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <BreadcrumbJsonLd items={[{ name: 'Home', url: SITE_URL }, { name: TITLE, url: `${SITE_URL}${PATH}` }]} />
      <MarketingHeader />

      <section className="border-b border-border bg-surface/50">
        <div className="mx-auto max-w-3xl px-6 py-16 sm:py-20">
          <p className="font-display text-sm font-semibold uppercase tracking-wide text-primary">
            A plain answer
          </p>
          <h1 className="mt-2 font-display text-3xl font-bold leading-tight tracking-tight sm:text-5xl">{TITLE}</h1>
          <p className="mt-5 text-base leading-relaxed text-muted-foreground sm:text-lg">
            Venturelyx is a growth platform built for local service businesses — the companies that get hired
            by homeowners in their own area, not shipped to. It finds the customers already searching for a
            business like yours, keeps every lead in one pipeline from first contact to paid invoice, and
            drafts your review replies, with a human approving everything AI writes before it goes out.
          </p>
        </div>
      </section>

      <main className="mx-auto max-w-3xl px-6 py-16">
        <section>
          <h2 className="font-display text-2xl font-bold tracking-tight">Who it's for</h2>
          <p className="mt-4 leading-relaxed text-muted-foreground">
            Venturelyx is built for local service businesses across the United States — HVAC, pool service,
            outdoor living (pavers, landscaping, pool decks), and home services more broadly. These are businesses that win
            or lose jobs based on who responds first, who shows up in a Google search, and who has the most
            recent, best reviews — exactly what Venturelyx is built to help with.
          </p>
        </section>

        <section className="mt-12">
          <h2 className="font-display text-2xl font-bold tracking-tight">The modules</h2>
          <p className="mt-4 leading-relaxed text-muted-foreground">
            Venturelyx is organized into modules. What's included depends on your plan — see{' '}
            <Link href="/#pricing" className="font-medium text-primary hover:underline">Pricing</Link>.
          </p>
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {MODULES.map((m) => (
              <div key={m.key} className="rounded-xl border border-border bg-surface p-5 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-display font-bold tracking-tight">{m.name}</div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                      m.status === 'live' ? 'bg-success/10 text-success'
                        : m.status === 'beta' ? 'bg-warning/10 text-warning'
                          : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {m.status}
                  </span>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{m.description}</p>
                {m.subtitle && <p className="mt-1 text-xs text-muted-foreground/80">{m.subtitle}</p>}
              </div>
            ))}
          </div>
        </section>

        <section className="mt-12">
          <h2 className="font-display text-2xl font-bold tracking-tight">Where we're based</h2>
          <p className="mt-4 leading-relaxed text-muted-foreground">
            Venturelyx is headquartered in {BASED_IN} and serves service businesses across the United
            States — the platform isn't limited to one state. LeadSource, the module that finds
            newly-registered businesses to prospect, covers a growing list of states (see the LeadSource
            feature page for exactly which ones are live today); every other module works for any local
            service business, wherever it operates.
          </p>
        </section>

        <section className="mt-12">
          <h2 className="font-display text-2xl font-bold tracking-tight">How the trial works</h2>
          <p className="mt-4 leading-relaxed text-muted-foreground">
            Signing up for the self-service Platform plan starts a 7-day free trial. A card is required at
            signup; it's charged automatically when the trial ends on day 8 unless you cancel first.
            Cancellation is self-service, from Settings, with no retention call. If that first charge fails,
            the account locks until the card is updated — nothing is deleted, and access resumes as soon as
            payment goes through. Growth Partner, Launch & Growth, and Founding Business are sales-assisted
            plans that start from a free Growth Scan rather than this self-service flow — see{' '}
            <Link href="/#pricing" className="font-medium text-primary hover:underline">Pricing</Link> for
            current rates and what's included in each.
          </p>
        </section>

        <section className="mt-12">
          <h2 className="font-display text-2xl font-bold tracking-tight">What AI does — and doesn't do</h2>
          <p className="mt-4 leading-relaxed text-muted-foreground">
            Every AI-drafted page, review reply, follow-up message, or outreach email in Venturelyx is a
            draft. A person approves it before it publishes or sends — there is no automated texting or
            calling anywhere in the product; a "text this lead" or "ask for a review by text" button opens
            the business owner's own phone with a draft message already filled in, which they review and
            send themselves.
          </p>
        </section>
      </main>

      <MarketingCtaBand
        title="See what Venturelyx finds for your business"
        subhead="Run a free Growth Scan — no obligation, no card required."
        ctaLabel="Get your free Growth Scan"
        ctaHref="/growth-scan"
      />
      <MarketingFooter />
    </div>
  );
}
