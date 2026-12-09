---
title: ScaleSEO
section: modules
module: scaleseo
order: 30
summary: Crawl your site for SEO issues, track local coverage and competitors, and get AI-drafted fixes.
---

# ScaleSEO

ScaleSEO crawls your website, scores it, and tells you what's wrong in plain
language. It also tracks a handful of competitors, flags service/location
pages you're missing, and (with AI Team on your plan) can draft fixes and
new pages for you.

## What it does

Add a site and ScaleSEO queues a crawl automatically. The crawl checks
technical health (broken links, errors, response time), content (titles,
meta descriptions, thin content, Q&A structure), local SEO (LocalBusiness
and FAQ structured data), and performance, and rolls them into one Health
score out of 100 plus subscores. Every finding comes with a severity
(critical, high, medium, or low), an explanation of what it means for your
customers, and who can fix it — you (DIY), AI (drafts it, you approve), or a
developer.

Beyond the crawl, ScaleSEO has:

- **Get Found** — an ordered local-SEO checklist (Google Business Profile,
  fixing crawl findings, missing pages, structured data, directory
  listings, reviews, and optional paid ads).
- **Keywords** — real query data from Google Search Console, once an admin
  connects it. No connection means no data — nothing is estimated or
  invented.
- **Coverage** — services you offer with no page targeting a city you
  serve, built from your catalog and service area crossed with what's
  actually been crawled.
- **Competitors** — up to 3 manually-added competitor domains, crawled
  and compared against your own scores.
- **AI Page Builder** — drafts new service, location, blog, or landing
  pages.
- **History** — every past crawl, its status, trigger, and the health
  score it produced.

A per-page breakdown (status code, title, word count, alt-text gaps,
response time, indexable or not) is one click away via **View pages**.

AI features here (drafting fixes, AI recommendations, the Page Builder,
Competitor Critique) need both ScaleSEO **and** [AI Team](/help/modules/ai-team)
on your plan. If AI Team isn't included, the crawl, scoring, Keywords,
Coverage, and Competitors tabs still work — you just won't see the AI
drafting buttons.

## How to...

### Add a site

Go to **ScaleSEO** and click **Add site** (admin role or higher). Fill in:

- **Website URL** and **Name** — required.
- **Environment** — production, staging, or development.
- **Primary site** — the one Command Center and other summaries use when
  they show a single SEO number for the business. Only one site can be
  primary.
- **Rendering** — turn this on if the site is built with React, Vue, or
  another JavaScript framework. Without it, a JS-rendered site crawls as a
  single empty page instead of its real content.
- **Count toward brand health score** — turn this off for a
  work-in-progress rebuild or staging copy so it doesn't drag down the
  score everyone else sees. A site with this off shows a "Not scored" tag
  in the site list.

Click **Add site**. A crawl is queued immediately — you don't need to
trigger it separately.

### Run a crawl (scan)

Open a site and click **Run a check now** (manager role or higher). This
queues a crawl job. If one is already running or queued for that site, you'll
see "A check is already running for this site" instead of a second one
starting. A crawl usually takes a minute or two; the Scanner tab polls
automatically and shows the score and first findings as soon as it's ready.

### Read your crawl results

Open the **Scanner** tab. The ring shows your overall Health score, with
subscores underneath (Technical, Content, Local SEO, AI Visibility,
Performance, and Reviews if that module is on your plan). Below that:

- **Health trend** — a sparkline of your score across recent crawls.
- **Priority Actions** — every open finding, grouped by issue code, each
  with a severity badge. Click a row to expand it for what it means for
  customers, why it matters, the fix steps, a time estimate, and who can do
  it. Where AI can genuinely draft the fix (titles, meta descriptions,
  schema, or a full page rewrite for weak Q&A structure), you'll see
  **Draft this fix** or **Rewrite with AI** instead of a how-to.
- **Local Rankings** — phrase-by-area position tracking, once a
  rank-tracking source is connected.
- **AI Answer Checks** — a weekly sample of how one AI model answers a real
  local-search question for your business, and whether you (or a
  competitor) got mentioned. This is a sample, not a ranking or a
  guarantee.

Click **View pages** from the site header for the full crawled-page table:
status code, title, word count, alt-text gaps, response time, and whether
each page is indexable.

### Use the SEO Assistant (AI features)

On the Scanner tab, click **What should I fix first?** for an AI
recommendation grounded in your actual crawl findings. On any fixable issue
in Priority Actions, click **Draft this fix** (or **Rewrite with AI** for
weak Q&A structure) to get a draft you review and copy in yourself — nothing
is published automatically. On the Competitors tab, once at least one
competitor has been scanned, **What should we do about this?** gives a
critique based on the real score comparison. All of this needs the AI Team
module in addition to ScaleSEO.

### Build a missing page

Open **Coverage** to see services you offer with no page for a city you
serve (ranked by how many services are missing in the same area). Click
**Build this page** (staff role or higher) to jump into **AI Page Builder**
with the service and location pre-filled. You can also open AI Page Builder
directly, pick a page type (service, location, blog post, landing page),
type a topic or target keyword, and click **Draft this page**. Click **Save
as draft** to keep it in the Drafted pages list — it isn't published
anywhere, it's saved inside Venturelyx for you to use.

### Add and track a competitor

Open the **Competitors** tab and click **Add competitor** (manager role or
higher, up to 3 per site). Enter their name and domain. This queues a public
crawl of up to 25 of their pages — it compares on-page and technical
factors (Technical, Content, Local/AI Visibility, Performance scores,
content topics each of you covers that the other doesn't, structured data
gaps). It does **not** measure their rankings, traffic, conversions, or
backlinks, and it can't see anything behind a login. Use **Re-scan** to
refresh a competitor's data, or **Remove** to stop tracking them (this also
deletes their crawl history).

## Common problems

**A crawl shows "retrying…" or "scan failed."** A failed crawl retries
automatically on its own — no action needed. "Scan failed" (dead or
cancelled) means it gave up; check that the site address is actually
reachable, then click **Run a check now** again. Any error message from the
last attempt shows under the status.

**A competitor shows "Blocked by robots.txt."** Their site's robots.txt
disallows crawling, and Venturelyx doesn't work around that — there's
nothing to show for that competitor until they change their robots.txt.

**Keywords tab says "Connect Google Search Console" or shows a reconnect
prompt.** Without a GSC connection, there's no real query data to show, so
nothing is faked. An admin connects it from Settings. If it already shows a
reconnect prompt, Google stopped honoring the saved connection (the grant
was revoked) and it needs to be reconnected, not just retried. Even once
connected, the first sync can take up to a day to show rows.

**Severity badges (critical/high/medium/low) but no "fix now" button.**
Not every issue is auto-fixable. The expanded row always tells you who can
do it: you (DIY), AI (draft it yourself from the button), or a developer —
for those, Venturelyx gives you the explanation and steps, not a one-click
fix.

**The whole ScaleSEO section is locked, or the AI buttons are missing.** If
the module itself is locked, ScaleSEO isn't included on your current plan —
see [Billing & Plans](/help/modules/billing). If ScaleSEO works but AI
buttons (Draft this fix, AI Page Builder, Competitor Critique) don't appear,
your plan has ScaleSEO without AI Team — both are required for those
specific features.
