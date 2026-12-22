import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';

// Base64-embedded once per process rather than fetched per-request — this
// runs in the Node (not edge) runtime, so plain fs access is fine, and the
// logo never changes without a redeploy anyway.
let logoDataUri: string | null = null;
function getLogoDataUri(): string {
  if (!logoDataUri) {
    const bytes = readFileSync(join(process.cwd(), 'public/brand/logo-full-white.png'));
    logoDataUri = `data:image/png;base64,${bytes.toString('base64')}`;
  }
  return logoDataUri;
}

export const OG_SIZE = { width: 1200, height: 630 };

/**
 * One branded OG card template, parameterized by eyebrow + title, reused
 * by every page's opengraph-image.tsx. Colors are the live brand tokens
 * from styles/globals.css (#020617 dark bg, #0047FF -> #0096E4 -> #00E5C8
 * gradient) — not next/og's defaults, and not a generic template, per the
 * task's "design must stay distinctive, not template-looking" rule. No
 * custom web font: Satori's woff2 support is unreliable, so this leans on
 * color/gradient/logo for distinctiveness instead of typography.
 */
export function renderOgImage(eyebrow: string, title: string) {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '64px 72px',
          background: '#020617',
          position: 'relative',
        }}
      >
        <div
          style={{
            position: 'absolute',
            top: -200,
            right: -200,
            width: 650,
            height: 650,
            borderRadius: '50%',
            background: 'radial-gradient(circle, #0047FF 0%, #0096E4 45%, rgba(0,229,200,0) 75%)',
            opacity: 0.55,
            display: 'flex',
          }}
        />
        <img src={getLogoDataUri()} width={260} height={58} style={{ display: 'flex' }} />
        <div style={{ display: 'flex', flexDirection: 'column', maxWidth: 980 }}>
          <div
            style={{
              display: 'flex',
              fontSize: 26,
              fontWeight: 700,
              letterSpacing: 2,
              textTransform: 'uppercase',
              color: '#00E5C8',
              marginBottom: 16,
            }}
          >
            {eyebrow}
          </div>
          <div
            style={{
              display: 'flex',
              fontSize: 56,
              fontWeight: 700,
              lineHeight: 1.15,
              color: '#F8FAFC',
            }}
          >
            {title}
          </div>
        </div>
      </div>
    ),
    { ...OG_SIZE },
  );
}
