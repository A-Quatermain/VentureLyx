import Link from 'next/link';
import type { Metadata } from 'next';
import { MarketingHeader } from '@/components/MarketingHeader';
import { MarketingFooter } from '@/components/MarketingFooter';
import { BreadcrumbJsonLd } from '@/components/JsonLd';
import { SITE_URL, SITE_NAME, BASED_IN, CONTACT_EMAIL } from '@/lib/siteFacts';

const PATH = '/terms';
const TITLE = 'Terms of Service';
const DESCRIPTION = `${SITE_NAME}'s Terms of Service: accounts, the trial and billing, AI features, third-party services, and more.`;

export const metadata: Metadata = {
  title: `${TITLE} — ${SITE_NAME}`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}${PATH}` },
  openGraph: { title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION, url: `${SITE_URL}${PATH}`, type: 'website' },
  twitter: { card: 'summary', title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION },
};

// DRAFT — same situation as privacy/page.tsx when it was first written:
// no Terms of Service page existed at all before this change, so this is
// a standard, conservative starting draft rather than a reviewed legal
// document. Have this reviewed before relying on it as final — update
// the effective date once it is, and remove this notice.
const LAST_UPDATED = 'December 22, 2026 (draft — pending legal review)';

export default function TermsOfServicePage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <BreadcrumbJsonLd items={[{ name: 'Home', url: SITE_URL }, { name: TITLE, url: `${SITE_URL}${PATH}` }]} />
      <MarketingHeader />
      <main className="mx-auto max-w-3xl px-6 py-16">
        <div className="mb-8 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-400">
          <strong>Draft.</strong> This page was generated as a starting point and has not been reviewed by counsel.
          Review and adjust before treating it as final.
        </div>

        <h1 className="font-display text-3xl font-bold tracking-tight">{TITLE}</h1>
        <p className="mt-1 text-sm text-muted-foreground">Last updated: {LAST_UPDATED}</p>

        <div className="prose prose-sm mt-8 max-w-none text-foreground [&_h2]:font-display [&_h2]:text-lg [&_h2]:font-bold [&_h2]:tracking-tight [&_h2]:mt-8 [&_p]:mt-3 [&_p]:leading-relaxed [&_p]:text-muted-foreground [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5 [&_li]:mt-1 [&_li]:text-muted-foreground">
          <h2>Who we are</h2>
          <p>
            Venturelyx (&ldquo;Venturelyx,&rdquo; &ldquo;we&rdquo;) is a growth platform for local service
            businesses, based in {BASED_IN}. These terms govern your use of venturelyx.com and the
            Venturelyx application, including the Free Growth Scan and any business account you create
            with us. By using either, you agree to these terms and to our{' '}
            <Link href="/privacy" className="underline">Privacy Policy</Link>.
          </p>

          <h2>Accounts and acceptable use</h2>
          <ul>
            <li>You&rsquo;re responsible for the accuracy of the information you give us and for what
              happens under your account, including actions taken by members you invite.</li>
            <li>You won&rsquo;t use Venturelyx to send unlawful, deceptive, or abusive communications, to
              scrape or attack the platform, or to violate another party&rsquo;s rights.</li>
            <li>Grow&rsquo;s email sending and LeadSource&rsquo;s prospecting must follow applicable law
              (including CAN-SPAM) and Venturelyx&rsquo;s own sending rules — see the{' '}
              <Link href="/resources" className="underline">Help Center</Link> for specifics.</li>
            <li>We can suspend or terminate an account that violates these terms, abuses the platform, or
              creates risk for other customers, our email-sending reputation, or Venturelyx itself.</li>
          </ul>

          <h2>The trial, billing, and cancellation</h2>
          <p>
            Signing up for the self-service Platform plan starts a 7-day free trial. A valid card is
            required at signup and is charged automatically for the then-current price when the trial ends
            on day 8, unless you cancel before then. Growth Partner, Launch & Growth, and Founding Business
            are sales-assisted plans arranged separately and don&rsquo;t go through this self-service trial.
          </p>
          <p>
            You can cancel any time, self-service, from Settings — no retention call, no cancellation fee.
            If a trial&rsquo;s first charge fails, or if your subscription later lapses into non-payment, your
            account is locked: access pauses until a valid payment method is on file and the balance is paid.
            Nothing is deleted when an account locks — access resumes as soon as payment succeeds. See{' '}
            <Link href="/what-is-venturelyx" className="underline">What is Venturelyx</Link> for a plain
            summary, and <Link href="/#pricing" className="underline">Pricing</Link> for current rates.
          </p>

          <h2>Your data</h2>
          <p>
            Data you or your customers put into Venturelyx — leads, jobs, contacts, reviews, and everything
            else in your account — is yours. You can export or delete it at any time from Settings. We
            don&rsquo;t share one business&rsquo;s account data with another, and we don&rsquo;t sell it.
            See our <Link href="/privacy" className="underline">Privacy Policy</Link> for how we handle
            personal information more broadly.
          </p>

          <h2>AI features</h2>
          <p>
            Venturelyx uses AI to draft content — review replies, follow-up messages, outreach emails,
            and SEO page recommendations, among others. Every AI-drafted item is a draft: it requires a
            person in your account to approve it before it publishes or sends, and there is no automated
            texting or calling anywhere in the product. AI drafts can be wrong, out of date, or not what
            you&rsquo;d have written yourself — review every draft before approving it. We don&rsquo;t
            guarantee the accuracy of anything AI drafts.
          </p>

          <h2>Third-party services</h2>
          <p>
            Venturelyx relies on third-party services to operate, including Stripe (payments), Meta (the
            Meta Pixel and Conversions API on our public marketing pages), Google (if you connect Google
            Search Console), and, if your business connects its own key, an email verification provider
            (MillionVerifier, NeverBounce, or ZeroBounce). Each provider&rsquo;s own terms and privacy
            practices govern its handling of information that passes through it — see our{' '}
            <Link href="/privacy" className="underline">Privacy Policy</Link> for the details of each.
          </p>

          <h2>Limitation of liability</h2>
          <p>
            Venturelyx is provided &ldquo;as is.&rdquo; To the maximum extent the law allows, we aren&rsquo;t
            liable for indirect, incidental, or consequential damages, or for lost profits or data, arising
            from your use of the platform. Our total liability for any claim is limited to the amount you
            paid us in the 12 months before the claim arose.
          </p>

          <h2>Termination</h2>
          <p>
            You can stop using Venturelyx and cancel your account at any time. We can suspend or terminate
            an account for violating these terms, non-payment, or risk to the platform or other customers.
            On termination, your right to use Venturelyx ends; you can still request an export of your data
            for a reasonable period afterward by contacting us below.
          </p>

          <h2>Governing law</h2>
          <p>
            These terms are governed by the laws of the State of Florida, without regard to its conflict-of-laws
            rules.
          </p>

          <h2>Changes to these terms</h2>
          <p>
            We&rsquo;ll update the date at the top of this page when these terms change and, for a material
            change, make a reasonable effort to let current customers know.
          </p>

          <h2>Contact us</h2>
          <p>
            Questions about these terms? Email{' '}
            <a href={`mailto:${CONTACT_EMAIL}`} className="underline">{CONTACT_EMAIL}</a>.
          </p>
        </div>

        <Link href="/" className="mt-10 inline-block text-sm text-primary underline">
          &larr; Back to venturelyx.com
        </Link>
      </main>
      <MarketingFooter />
    </div>
  );
}
