import Link from 'next/link';
import { SOCIAL_LINKS } from '@/lib/social';

const COLUMNS: Array<{ title: string; links: Array<{ label: string; href: string }> }> = [
  {
    title: 'Product',
    links: [
      { label: 'What is Venturelyx', href: '/what-is-venturelyx' },
      { label: 'Pricing', href: '/#pricing' },
      { label: 'Growth Scan', href: '/growth-scan' },
    ],
  },
  {
    title: 'Features',
    links: [
      { label: 'Speed-to-lead', href: '/features/speed-to-lead' },
      { label: 'Google reviews', href: '/features/google-reviews' },
      { label: 'Growth Scan', href: '/features/growth-scan' },
      { label: 'Approval Inbox', href: '/features/approval-inbox' },
      { label: 'LeadSource', href: '/features/leadsource' },
      { label: 'Grow', href: '/features/grow' },
    ],
  },
  {
    title: 'Industries',
    links: [
      { label: 'HVAC', href: '/industries/hvac' },
      { label: 'Pools', href: '/industries/pools' },
      { label: 'Outdoor living', href: '/industries/outdoor-living' },
      { label: 'Home services', href: '/industries/home-services' },
    ],
  },
  {
    title: 'Resources',
    links: [
      { label: 'FAQ', href: '/faq' },
      { label: 'Help Center', href: '/resources' },
      { label: 'Terms of service', href: '/terms' },
      { label: 'Privacy policy', href: '/privacy' },
    ],
  },
];

/** Shared footer for every public marketing page. Social links render only
 *  once SOCIAL_LINKS (lib/social.ts) is filled in with real profile URLs —
 *  empty today, so the row simply doesn't appear yet. */
export function MarketingFooter() {
  return (
    <footer className="border-t border-border">
      <div className="mx-auto max-w-6xl px-6 py-12">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          {COLUMNS.map((col) => (
            <div key={col.title}>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{col.title}</p>
              <ul className="mt-3 flex flex-col gap-2">
                {col.links.map((l) => (
                  <li key={l.href}>
                    <Link href={l.href} className="text-sm text-muted-foreground hover:text-foreground">
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-10 flex flex-col items-center gap-4 border-t border-border pt-6 text-xs text-muted-foreground sm:flex-row sm:justify-between">
          <p>&copy; 2026 Venturelyx &middot; We build businesses, not websites.</p>
          {SOCIAL_LINKS.length > 0 && (
            <div className="flex items-center gap-4">
              {SOCIAL_LINKS.map((s) => (
                <a
                  key={s.key}
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer me"
                  className="hover:text-foreground"
                >
                  {s.label}
                </a>
              ))}
            </div>
          )}
        </div>
      </div>
    </footer>
  );
}
