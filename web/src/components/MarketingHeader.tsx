import Link from 'next/link';
import { ArrowRight } from '@phosphor-icons/react/ssr';
import { ThemeToggle } from '@/components/ThemeToggle';

/** Shared header for every public marketing page — extracted from the
 *  landing page so new content pages (features, industries, FAQ, help)
 *  carry the same distinctive top bar instead of each building their own. */
export function MarketingHeader() {
  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
        <Link href="/" className="shrink-0">
          <img src="/brand/logo-full.png" alt="Venturelyx" className="h-8 w-auto dark:hidden sm:h-10" />
          <img src="/brand/logo-full-white.png" alt="Venturelyx" className="hidden h-8 w-auto dark:block sm:h-10" />
        </Link>
        <div className="flex items-center gap-3">
          <ThemeToggle />
          <Link href="/sign-in" className="hidden text-sm text-muted-foreground hover:text-foreground sm:inline">
            Sign in
          </Link>
          <Link
            href="/register"
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground shadow-sm transition hover:bg-primary-hover hover:shadow-md"
          >
            Get started <ArrowRight size={14} weight="bold" />
          </Link>
        </div>
      </div>
    </header>
  );
}
