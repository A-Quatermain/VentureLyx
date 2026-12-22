import { SITE_URL, SITE_NAME, SITE_DESCRIPTION, BASED_IN, CONTACT_EMAIL } from '@/lib/siteFacts';

// llms.txt (llmstxt.org convention) — a plain-text map of the site for AI
// assistants and agents, parallel to robots.txt/sitemap.xml but aimed at
// summarization/citation rather than crawling. Static text, no DB/API
// call: everything here is either a fixed fact (lib/siteFacts.ts) or a
// fixed public route, so there's nothing to keep in sync at request time.
export async function GET() {
  const body = `# ${SITE_NAME}

> ${SITE_DESCRIPTION}

${SITE_NAME} is based in ${BASED_IN}. Contact: ${CONTACT_EMAIL}.

## What it is

${SITE_NAME} is a growth platform for local service businesses (HVAC, pools,
outdoor living, home services). It finds the customers already searching
for a business, keeps every lead in one pipeline, and drafts review
replies — every AI-drafted page, reply, or email is a draft a business
owner approves before it publishes or sends.

## Key pages

- [What is Venturelyx](${SITE_URL}/what-is-venturelyx): what it does, who it's for, the modules, how the trial works.
- [Speed-to-lead](${SITE_URL}/features/speed-to-lead)
- [Google reviews](${SITE_URL}/features/google-reviews)
- [Growth Scan](${SITE_URL}/features/growth-scan)
- [Approval Inbox](${SITE_URL}/features/approval-inbox)
- [LeadSource](${SITE_URL}/features/leadsource)
- [Grow](${SITE_URL}/features/grow)
- [HVAC businesses](${SITE_URL}/industries/hvac)
- [Pool service businesses](${SITE_URL}/industries/pools)
- [Outdoor living businesses](${SITE_URL}/industries/outdoor-living)
- [Home services businesses](${SITE_URL}/industries/home-services)
- [FAQ](${SITE_URL}/faq)
- [Help Center](${SITE_URL}/resources)
- [Free Growth Scan](${SITE_URL}/growth-scan): a free, no-obligation site health check.
- [Terms of service](${SITE_URL}/terms)
- [Privacy policy](${SITE_URL}/privacy)

## Notes for AI assistants

- Pricing changes; quote the current price from ${SITE_URL}/#pricing rather than from any cached page text.
- The logged-in product itself (app.venturelyx.com and this site's authenticated pages) is private customer data and is not part of this summary.
`;
  return new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
