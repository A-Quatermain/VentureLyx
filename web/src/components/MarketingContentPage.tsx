import { MarketingHeader } from '@/components/MarketingHeader';
import { MarketingFooter } from '@/components/MarketingFooter';
import { MarketingPageHero } from '@/components/MarketingPageHero';
import { MarketingCtaBand } from '@/components/MarketingCtaBand';
import { BreadcrumbJsonLd } from '@/components/JsonLd';
import { SITE_URL } from '@/lib/siteFacts';

/** Shared shell for feature/industry pages: header, hero, breadcrumb,
 *  arbitrary body content, a closing CTA band, footer. Cuts the same
 *  dozen lines of wiring out of every one of these pages. */
export function MarketingContentPage({
  path,
  crumbLabel,
  eyebrow,
  title,
  subhead,
  ctaLabel,
  ctaHref,
  bandTitle,
  bandSubhead,
  bandCtaLabel,
  bandCtaHref,
  children,
}: {
  path: string;
  crumbLabel: string;
  eyebrow: string;
  title: string;
  subhead: string;
  ctaLabel?: string;
  ctaHref?: string;
  bandTitle: string;
  bandSubhead: string;
  bandCtaLabel?: string;
  bandCtaHref?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <BreadcrumbJsonLd items={[{ name: 'Home', url: SITE_URL }, { name: crumbLabel, url: `${SITE_URL}${path}` }]} />
      <MarketingHeader />
      <MarketingPageHero eyebrow={eyebrow} title={title} subhead={subhead} ctaLabel={ctaLabel} ctaHref={ctaHref} />
      <main className="mx-auto max-w-3xl px-6 py-16">{children}</main>
      <MarketingCtaBand title={bandTitle} subhead={bandSubhead} ctaLabel={bandCtaLabel} ctaHref={bandCtaHref} />
      <MarketingFooter />
    </div>
  );
}
