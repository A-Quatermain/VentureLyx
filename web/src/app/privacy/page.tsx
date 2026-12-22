import Link from 'next/link';
import type { Metadata } from 'next';
import { MarketingHeader } from '@/components/MarketingHeader';
import { MarketingFooter } from '@/components/MarketingFooter';
import { BreadcrumbJsonLd } from '@/components/JsonLd';
import { SITE_URL, SITE_NAME } from '@/lib/siteFacts';

const PATH = '/privacy';
const TITLE = 'Privacy Policy';
const DESCRIPTION = `${SITE_NAME}'s Privacy Policy: what we collect, how we use it, and who we share it with.`;

export const metadata: Metadata = {
  title: `${TITLE} — ${SITE_NAME}`,
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}${PATH}` },
  openGraph: { title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION, url: `${SITE_URL}${PATH}`, type: 'website' },
  twitter: { card: 'summary', title: `${TITLE} — ${SITE_NAME}`, description: DESCRIPTION },
};

// DRAFT — this page did not exist before this change; there was nothing
// to extend with a Meta Pixel section (the only thing actually asked
// for), so this is a standard, conservative starting policy instead.
// Have this reviewed before relying on it as your actual legal privacy
// policy — update the effective date once it is, and remove this notice.
const LAST_UPDATED = 'December 16, 2026 (draft — pending legal review)';

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
    <BreadcrumbJsonLd items={[{ name: 'Home', url: SITE_URL }, { name: TITLE, url: `${SITE_URL}${PATH}` }]} />
    <MarketingHeader />
    <main className="mx-auto max-w-3xl px-6 py-16 text-foreground">
      <div className="mb-8 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-400">
        <strong>Draft.</strong> This page was generated as a starting point and has not been reviewed by counsel.
        Review and adjust before treating it as final.
      </div>

      <h1 className="font-display text-3xl font-bold tracking-tight">{TITLE}</h1>
      <p className="mt-1 text-sm text-muted-foreground">Last updated: {LAST_UPDATED}</p>

      <div className="prose prose-sm mt-8 max-w-none text-foreground [&_h2]:font-display [&_h2]:text-lg [&_h2]:font-bold [&_h2]:tracking-tight [&_h2]:mt-8 [&_p]:mt-3 [&_p]:leading-relaxed [&_p]:text-muted-foreground [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5 [&_li]:mt-1 [&_li]:text-muted-foreground">
        <h2>Who this covers</h2>
        <p>
          This policy describes how Venturelyx (&ldquo;Venturelyx,&rdquo; &ldquo;we&rdquo;) handles personal
          information collected through venturelyx.com and the Venturelyx application, including the
          Free Growth Scan and the business accounts businesses create with us.
        </p>

        <h2>What we collect</h2>
        <ul>
          <li>Information you give us directly — your name, email, phone number, business name and
            website, and anything you type into a form (including the Growth Scan unlock form and the
            &ldquo;have us set it up&rdquo; request form).</li>
          <li>Information about how you use our site and app — pages visited, links clicked, and
            similar usage data, including through the Meta Pixel described below.</li>
          <li>Information you store in your Venturelyx account on your customers&rsquo; behalf, if you
            are a Venturelyx customer — that data is governed by your agreement with Venturelyx and is
            never shared across businesses.</li>
        </ul>

        <h2>How we use it</h2>
        <ul>
          <li>To run a Growth Scan and send you the results.</li>
          <li>To create and operate your account, including billing and your 7-day trial.</li>
          <li>To respond to a request you&rsquo;ve made, like &ldquo;have us set it up.&rdquo;</li>
          <li>To measure and improve our own advertising, as described below.</li>
          <li>To comply with the law and enforce our own agreements.</li>
        </ul>

        <h2>Meta Pixel &amp; Conversions API</h2>
        <p>
          On our public marketing pages (not inside the logged-in app), we use the Meta Pixel and
          Meta&rsquo;s Conversions API to understand how people arrive at our site from our own Facebook
          and Instagram ads and to measure whether those ads lead to a Growth Scan, a signup, a trial,
          or a purchase. This sends Meta a hashed (not plaintext) version of information like your email
          address, together with the page you were on and the action you took. If you came to our site
          through one of our ads, Meta may use this to measure and improve how we reach people like you;
          it does not give Venturelyx access to your Facebook or Instagram account. Meta&rsquo;s own use of
          this information is described in{' '}
          <a href="https://www.facebook.com/privacy/policy/" target="_blank" rel="noreferrer" className="underline">
            Meta&rsquo;s Privacy Policy
          </a>.
        </p>
        <p>
          A business using Venturelyx may separately choose to connect its own Meta Pixel and
          Conversions API integration for its own leads and customers. That business — not
          Venturelyx — controls that integration and is responsible for its own disclosures to its own
          customers about it.
        </p>

        <h2>Who we share it with</h2>
        <ul>
          <li>Service providers who help us run Venturelyx — for example, our email delivery provider,
            our payment processor (Stripe), and our hosting provider — only to the extent needed to
            provide the service.</li>
          <li>Meta, as described above.</li>
          <li>Google, if you connect Google Search Console to your account — Venturelyx receives your
            site&rsquo;s own search-performance data from Google through that connection; nothing is sent
            to Google beyond what the connection itself requires.</li>
          <li>An email verification provider (MillionVerifier, NeverBounce, or ZeroBounce), as described
            below, if your business sends email through Grow or LeadSource.</li>
          <li>Nobody else, and never for sale.</li>
        </ul>

        <h2>Email verification providers</h2>
        <p>
          If your business uses Grow or LeadSource to send or find email, Venturelyx checks an address is
          real before relying on it by sending it to an email verification provider &mdash; MillionVerifier,
          NeverBounce, or ZeroBounce &mdash; once that business connects its own key for one of these
          providers. We don&rsquo;t run this check with a shared key on a business&rsquo;s behalf; without a
          connected key, no address is sent anywhere and the contact is simply held as unverified. When a
          business does connect one, only the email address itself is sent, for the sole purpose of
          checking it&rsquo;s deliverable, and that business&rsquo;s own agreement with its chosen provider
          governs that provider&rsquo;s use of it.
        </p>

        <h2>Your choices</h2>
        <p>
          You can ask us what personal information we have about you, ask us to correct or delete it, or
          opt out of marketing communications at any time by contacting us below. If you manage ad
          preferences with Meta directly, their own tools let you control how your activity is used for
          ads across the sites and apps you visit.
        </p>

        <h2>Data retention</h2>
        <p>
          We keep information for as long as needed to provide the service, comply with our legal
          obligations, or resolve disputes, and delete or anonymize it afterward.
        </p>

        <h2>Changes to this policy</h2>
        <p>
          We&rsquo;ll update the date at the top of this page when this policy changes and, for a
          material change, make a reasonable effort to let current customers know.
        </p>

        <h2>Contact us</h2>
        <p>
          Questions about this policy? Email{' '}
          <a href="mailto:privacy@venturelyx.com" className="underline">privacy@venturelyx.com</a>.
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
