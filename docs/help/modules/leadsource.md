---
title: LeadSource
section: modules
module: leadsource
order: 50
summary: Find brand-new Florida business filings in your area and track them as leads — real filing data only, never a guessed email.
---

# LeadSource

LeadSource finds businesses that just registered with the State of Florida
(Sunbiz) in the counties or zip codes you pick, so you can reach out before
anyone else does. In the app it lives at **Source** in the left nav — the
page is titled "Source," even though the module is called LeadSource.

## What it does

LeadSource reads Florida Sunbiz's public filing data — new corporations,
LLCs, and fictitious name (DBA) registrations. For each match you get the
business name, its recorded legal structure (LLC, domestic for-profit,
etc.), principal address, and filing date, pulled straight from the state
record.

It does **not** guess or invent an email address or phone number. If a lead
shows an email or phone, that came from the public filing record itself, not
from LeadSource making one up. The one thing LeadSource does guess is an
industry label — a rough category like "Roofing" or "Plumbing," matched
from keywords in the business name — and that guess is always marked
"(guessed)" everywhere it appears, in the app and in CSV exports, so it's
never mistaken for a recorded fact.

LeadSource only covers Florida today. If your business's service area
isn't in Florida, the Search tab tells you so and shows which states are
covered.

Every matching business also gets an **enrichment status** — New,
Enriching, Enriched, or Skipped — that your team sets by hand to track
where each lead is in your own follow-up process. LeadSource doesn't change
this status automatically.

## How to...

### Choose your area and run a search

1. Go to **Source → Search**.
2. Add one or more Florida **counties** and/or **zip codes** in the filter
   chips. You can use either or both — if you set both, results have to
   match a zip inside one of your chosen counties.
3. Optionally narrow by **filing type** (e.g. FLAL for a Florida LLC, DOMP
   for a domestic for-profit), **name keywords** (e.g. "roofing"), and how
   recently the business filed (**filed within — days**, up to 365).
4. Check **Include fictitious names (DBAs)** if you also want to see new
   trade-name filings, not just new companies.
5. Click **Run search** to see matches. Nothing is added to your tracked
   leads until you explicitly add it — see below.

### Search with plain English (AI-assisted)

Instead of setting filters by hand, type a request like "new roofing LLCs
in Palm Beach County filed in the last 2 weeks" into the box at the top of
the Search tab and click **Suggest filters**. LeadSource turns that into
filter chips — counties, filing types, keywords, and a date window — which
you can still edit before running anything. It never runs the search for
you automatically; you always get a **Run search** click to confirm. If it
can't understand the request, it tells you to edit the filters by hand
instead of guessing.

### Save a search

Set your filters (by hand or with AI assist), then type a name in the
**Save as...** box and click **Save**. Saved searches appear as buttons
above your results — click one any time to re-run it with one click. Saving
and editing saved searches requires the manager role or above.

### Add matches to your tracked leads

Search results are a preview — they aren't tracked leads yet. Check the
box next to each business you want to keep, then click **Add to leads**.
Anything already in your leads list is skipped automatically, so running
the same search twice won't create duplicates. This requires the manager
role or above.

### Work your leads list

Go to **Source → Your leads** to see everything you've added (plus
anything your organization's standing filter settings pulled in
automatically). Filter by status or by source (corporate filings vs.
fictitious names), and update each lead's status — New, Enriching,
Enriched, Skipped — as you work it. The list is paginated; use Previous/Next
to page through large lists.

### Export to CSV

On the **Your leads** tab, click **Export CSV**. The export includes
business name, address, phone, email, the recorded legal type, and the
guessed industry (clearly labeled as a guess in its own column). **Export
is owner-only** — managers and viewers can see and work leads in the app,
but can't export them.

### Set up a bring-your-own Brave Search key

LeadSource can optionally use your own Brave Search API key to help find a
newly filed business's own website. This is owner-only, since Brave bills
your organization directly for usage. To set it up: go to Source settings,
enter your Brave Search API key, set a monthly search cap, and click **Test
key** to confirm it works before relying on it. You can remove the key at
any time.

### Verify a found email before trusting it

Once LeadSource finds an email on a business's own confirmed website, it
can optionally run that address through ZeroBounce before marking the lead
"enriched" — see [Verify emails with ZeroBounce](/help/modules/verify-emails-zerobounce)
for how to set that up (it's the same key Grow uses, one setup for both).
Without a key, a found email is still shown, just marked unverified.

## Common problems

**No results for my area.** Your county/zip filters may be too narrow, or
there just haven't been new filings matching your filters in the date
window you chose. Try widening the "filed within" window or removing a
keyword filter.

**"Not yet available in your area."** LeadSource only has data for Florida
right now. If your service area is outside Florida, Search will show you
the current state coverage table instead of results.

**I can't see the Export CSV button.** CSV export is restricted to the
owner role. Ask your account owner to export on your behalf, or to upgrade
your role if that's appropriate for your team.

**A lead has no email or phone.** That's expected for most new filings —
Sunbiz doesn't always include contact details, and LeadSource never
invents one to fill the gap. If you've set up a Brave Search key, the
business's own website (once found) is the best next place to look for
contact info.

**My saved search isn't showing new businesses I expect.** Saved searches
run on-demand with the filters you saved — they don't notify you
automatically. Re-run the saved search to see current matches.
