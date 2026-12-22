import Link from 'next/link';
import { ArrowRight } from '@phosphor-icons/react/ssr';

export function MarketingCtaBand({
  title,
  subhead,
  ctaLabel = 'Start free',
  ctaHref = '/register',
}: {
  title: string;
  subhead: string;
  ctaLabel?: string;
  ctaHref?: string;
}) {
  return (
    <section className="border-y border-border bg-surface">
      <div className="mx-auto flex max-w-4xl flex-col items-center gap-4 px-6 py-16 text-center">
        <h2 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">{title}</h2>
        <p className="max-w-xl text-muted-foreground">{subhead}</p>
        <Link
          href={ctaHref}
          className="mt-2 inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary-hover hover:shadow-md"
        >
          {ctaLabel} <ArrowRight size={16} weight="bold" />
        </Link>
      </div>
    </section>
  );
}
