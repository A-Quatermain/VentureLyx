import { NextResponse, type NextRequest } from 'next/server';

// The two Growth Scan entry pages are consolidated to /growth-scan — this
// is a literal 301 (not next.config.js's redirects(), which only offers
// 307/308) because the ad accounts pointing at the old URL were set up
// expecting a permanent 301. The query string (utm_* included) carries
// over unchanged since it's copied onto the destination URL as-is.
export function middleware(req: NextRequest) {
  if (req.nextUrl.pathname === '/free-growth-scan') {
    const url = req.nextUrl.clone();
    url.pathname = '/growth-scan';
    return NextResponse.redirect(url, 301);
  }
}

export const config = {
  matcher: '/free-growth-scan',
};
