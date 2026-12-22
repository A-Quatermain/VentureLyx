import { SITE_URL, SITE_NAME, SITE_DESCRIPTION, CONTACT_EMAIL } from '@/lib/siteFacts';
import { SOCIAL_LINKS } from '@/lib/social';

/** Renders one JSON-LD <script> block. Shared by every schema component
 *  below so the serialization (and the XSS-safe escape of `<`) happens in
 *  exactly one place. */
function JsonLdScript({ data }: { data: Record<string, unknown> }) {
  return (
    <script
      type="application/ld+json"
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }}
    />
  );
}

/** One Organization block, meant to appear once per page (every page that
 *  renders it says the same thing — that's the point: "consistent business
 *  facts ... in structured data"). sameAs only includes links that are
 *  actually filled in lib/social.ts. */
export function OrganizationJsonLd() {
  return (
    <JsonLdScript
      data={{
        '@context': 'https://schema.org',
        '@type': 'Organization',
        name: SITE_NAME,
        url: SITE_URL,
        description: SITE_DESCRIPTION,
        logo: `${SITE_URL}/brand/logo-full.png`,
        email: CONTACT_EMAIL,
        ...(SOCIAL_LINKS.length > 0 ? { sameAs: SOCIAL_LINKS.map((s) => s.url) } : {}),
      }}
    />
  );
}

/** SoftwareApplication block for the product itself. Deliberately no
 *  `offers` — the hard rule for this task is never touch pricing/plan
 *  content, and the safest way to honor that in structured data is to
 *  not represent prices here at all rather than try to keep a schema
 *  copy in sync with lib/pricing.ts and Stripe. */
export function SoftwareApplicationJsonLd() {
  return (
    <JsonLdScript
      data={{
        '@context': 'https://schema.org',
        '@type': 'SoftwareApplication',
        name: SITE_NAME,
        url: SITE_URL,
        description: SITE_DESCRIPTION,
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Web',
      }}
    />
  );
}

export function FaqJsonLd({ items }: { items: Array<{ q: string; a: string }> }) {
  return (
    <JsonLdScript
      data={{
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: items.map((i) => ({
          '@type': 'Question',
          name: i.q,
          acceptedAnswer: { '@type': 'Answer', text: i.a },
        })),
      }}
    />
  );
}

export function BreadcrumbJsonLd({ items }: { items: Array<{ name: string; url: string }> }) {
  return (
    <JsonLdScript
      data={{
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: items.map((i, idx) => ({
          '@type': 'ListItem',
          position: idx + 1,
          name: i.name,
          item: i.url,
        })),
      }}
    />
  );
}
