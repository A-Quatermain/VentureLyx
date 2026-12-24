import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import Script from 'next/script';
import '@/styles/globals.css';
import { SITE_URL } from '@/lib/siteFacts';

// Self-hosted from public/fonts/ rather than next/font/google: the
// Docker build container can't reach fonts.googleapis.com (BuildKit's
// isolated builder network has no working egress there, even though the
// host and plain `docker run` containers do) — builds hung indefinitely
// mid-build fetching them. Self-hosting makes the build network-independent
// and faster; files are pre-subset to exactly the glyphs this app uses.
//
// One family (IBM Plex Sans) for both --font-display and --font-ui now —
// docs/design_guidelines.json dropped the separate brutalist display face
// (Chivo) in favor of weight/size alone carrying heading hierarchy. Kept as
// two separate font-display declarations (rather than pointing font-display
// at --font-ui) so the two Tailwind classes can still diverge later without
// touching every call site again.
const display = localFont({
  src: [
    { path: '../../public/fonts/ibm-plex-sans-600.woff2', weight: '600' },
    { path: '../../public/fonts/ibm-plex-sans-700.woff2', weight: '700' },
  ],
  variable: '--font-display',
});
const ui = localFont({
  src: [
    { path: '../../public/fonts/ibm-plex-sans-400.woff2', weight: '400' },
    { path: '../../public/fonts/ibm-plex-sans-500.woff2', weight: '500' },
    { path: '../../public/fonts/ibm-plex-sans-600.woff2', weight: '600' },
  ],
  variable: '--font-ui',
});
const mono = localFont({
  src: [
    { path: '../../public/fonts/jetbrains-mono-400.woff2', weight: '400' },
    { path: '../../public/fonts/jetbrains-mono-500.woff2', weight: '500' },
    { path: '../../public/fonts/jetbrains-mono-600.woff2', weight: '600' },
    { path: '../../public/fonts/jetbrains-mono-700.woff2', weight: '700' },
  ],
  variable: '--font-mono',
});

export const metadata: Metadata = {
  // So every page's relative opengraph-image.tsx route (and any other
  // relative metadata URL) resolves against the real site instead of
  // localhost:3000 — this is read by the whole app, authenticated pages
  // included, but harmless there since the private pages all carry
  // noindex and don't set their own OG images.
  metadataBase: new URL(SITE_URL),
  title: 'Venturelyx — Command Center',
  manifest: '/manifest.json',
  appleWebApp: { title: 'Venturelyx', statusBarStyle: 'default' },
  icons: { apple: '/icons/pwa-192.png' },
};

export const viewport: Viewport = {
  themeColor: '#0047ff',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${display.variable} ${ui.variable} ${mono.variable}`}
      suppressHydrationWarning
    >
      {/* Password managers / dark-mode extensions inject attributes here
          before React hydrates; without this, that alone can make React
          abandon hydration and leave the DOM inert. */}
      <body suppressHydrationWarning>
        {/* Sets the .dark class before first paint so toggling theme never
            flashes light-then-dark. Light is the default per
            design_guidelines.json — this only ever adds the class, never
            removes what SSR already rendered. */}
        <Script id="theme-init" strategy="beforeInteractive">
          {`try{if(localStorage.getItem('theme')==='dark'){document.documentElement.classList.add('dark')}}catch(e){}`}
        </Script>
        {/* First-touch UTM capture — only writes if nothing is stored yet,
            so a later visit through a different link never overwrites
            whichever campaign first brought this visitor here. Read back
            by lib/attribution.ts at actual signup time (onboarding's
            POST /orgs), not at /auth/register — see that migration's
            own header for why. */}
        <Script id="attribution-init" strategy="beforeInteractive">
          {`try{
            if(!localStorage.getItem('vx_attribution')){
              var p=new URLSearchParams(location.search);
              var s=p.get('utm_source'),m=p.get('utm_medium'),c=p.get('utm_campaign');
              if(s||m||c){
                localStorage.setItem('vx_attribution',JSON.stringify({utm_source:s,utm_medium:m,utm_campaign:c}));
              }
            }
          }catch(e){}`}
        </Script>
        {/* PWA installability + the one listener web push notifications
            need (sw.js's own 'push' handler) — registered app-wide since
            both the marketing site and the authenticated app share this
            root layout, same as the two scripts above. afterInteractive
            (not beforeInteractive): this isn't needed before first
            paint, and service worker registration is explicitly not
            something to block hydration on. */}
        <Script id="sw-register" strategy="afterInteractive">
          {`try{if('serviceWorker' in navigator){navigator.serviceWorker.register('/sw.js')}}catch(e){}`}
        </Script>
        {children}
      </body>
    </html>
  );
}
