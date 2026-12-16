'use client';

/**
 * Venturelyx :: browser-side Meta Pixel — public pages only.
 *
 * There's no path-based guard in here on purpose: this only ever fires
 * on a page that imports and renders it, and nothing under
 * web/src/app/(app) does. Keeping the boundary "nobody imports this in
 * the logged-in app" rather than a runtime pathname check means there's
 * no way for it to silently start firing on an app page after a route
 * gets renamed/moved.
 *
 * NEXT_PUBLIC_META_PIXEL_ID is baked in at image build time (web/Dockerfile),
 * empty/unset disables this entirely — every function below is a no-op
 * in that case, and MetaPixel itself renders nothing.
 */
import Script from 'next/script';

const PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID;

declare global {
  interface Window { fbq?: (...args: unknown[]) => void; }
}

export function metaEventId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`; // non-secure-crypto fallback, fine for a dedup token
}

/** Fires a client-side Pixel event with the same event ID the server-side
 *  Conversions API call for this same action uses (see metaCapi.ts /
 *  routes passing `eventId` through) — Meta de-duplicates on that pair. */
export function trackMetaEvent(eventName: string, eventId: string, customData?: Record<string, unknown>): void {
  if (!PIXEL_ID || typeof window === 'undefined' || !window.fbq) return;
  window.fbq('track', eventName, customData ?? {}, { eventID: eventId });
}

/** Mount once near the top of a public page. Loads fbq and fires
 *  PageView on every mount (including client-side navigation between
 *  public pages), each with its own fresh event ID — PageView has no
 *  matching server-side CAPI call, so there's nothing to dedup it against. */
export function MetaPixel() {
  if (!PIXEL_ID) return null;

  return (
    <Script
      id="meta-pixel-base"
      strategy="afterInteractive"
      onReady={() => trackMetaEvent('PageView', metaEventId())}
    >
      {`!function(f,b,e,v,n,t,s)
      {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
      n.callMethod.apply(n,arguments):n.queue.push(arguments)};
      if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
      n.queue=[];t=b.createElement(e);t.async=!0;
      t.src=v;s=b.getElementsByTagName(e)[0];
      s.parentNode.insertBefore(t,s)}(window, document,'script',
      'https://connect.facebook.net/en_US/fbevents.js');
      fbq('init', '${PIXEL_ID}');`}
    </Script>
  );
}
