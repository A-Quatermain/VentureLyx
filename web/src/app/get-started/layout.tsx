import type { Metadata } from 'next';

// Covers both /get-started and /get-started/thank-you (layouts apply to
// nested routes) — a signup/checkout funnel, not content; the SEO task
// says to keep anything like this out of indexing. page.tsx here is a
// client component ('use client'), so metadata has to come from this
// sibling layout instead of the page itself.
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function GetStartedLayout({ children }: { children: React.ReactNode }) {
  return children;
}
