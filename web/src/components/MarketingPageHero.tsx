import Link from 'next/link';
import { ArrowRight } from '@phosphor-icons/react/ssr';

/** Shared hero for every content page (features, industries, FAQ, what-is)
 *  — eyebrow + H1 + subhead + CTA, the same visual language as the
 *  homepage's sections (font-display headings, primary-colored eyebrow)
 *  without re-running its full video treatment on every page. */
export function MarketingPageHero({
  eyebrow,
  title,
  subhead,
  ctaLabel = 'Start free',
  ctaHref = '/register',
}: {
  eyebrow: string;
  title: string;
  subhead: string;
  ctaLabel?: string;
  ctaHref?: string;
}) {
  return (
    <section className="border-b border-border bg-surface/50">
      <div className="mx-auto max-w-4xl px-6 py-16 sm:py-20">
        <p className="font-display text-sm font-semibold uppercase tracking-wide text-primary">{eyebrow}</p>
        <h1 className="mt-2 font-display text-3xl font-bold leading-tight tracking-tight sm:text-5xl">{title}</h1>
        <p className="mt-5 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">{subhead}</p>
        <div className="mt-8">
          <Link
            href={ctaHref}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary-hover hover:shadow-md"
          >
            {ctaLabel} <ArrowRight size={16} weight="bold" />
          </Link>
        </div>
      </div>
    </section>
  );
}
