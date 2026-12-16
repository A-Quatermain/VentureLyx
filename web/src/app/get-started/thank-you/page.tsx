'use client';

/**
 * Venturelyx :: public hand-off page between Stripe Checkout and the app.
 *
 * `/billing/checkout`'s success_url points a brand-new self-service
 * signup here (never an existing org adding a module — see that route's
 * own comment) specifically so the browser Meta Pixel's StartTrial can
 * fire from a public page, per the Meta Pixel rule: never inside the
 * logged-in app. ?event_id is the same id billing.ts carried through
 * Stripe's subscription metadata for the server-side CAPI StartTrial
 * (routes/billing.ts's checkout.session.completed handler) to dedup
 * against.
 */
import { useEffect } from 'react';
import { MetaPixel, trackMetaEvent } from '@/components/MetaPixel';
import { APP_BASE_URL } from '@/lib/config';

export default function ThankYouPage() {
  useEffect(() => {
    const eventId = new URLSearchParams(window.location.search).get('event_id');
    if (eventId) trackMetaEvent('StartTrial', eventId);

    const timer = setTimeout(() => {
      window.location.href = `${APP_BASE_URL}/settings?billing=success`;
    }, 1500);
    return () => clearTimeout(timer);
  }, []);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <MetaPixel />
      <div className="text-center">
        <p className="font-display text-lg font-bold tracking-tight">You&rsquo;re in — trial started</p>
        <p className="mt-2 text-sm text-muted-foreground">Taking you to your dashboard…</p>
      </div>
    </main>
  );
}
