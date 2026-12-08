# Venturelyx — LeadSource contact-discovery/enrichment provider research

RESEARCH ONLY — no code changes accompany this document. Compares
dedicated B2B contact/enrichment APIs against one requirement that
rules most of them out immediately: the provider's own terms must allow
storing results in our DB and showing them to our customers inside our
product, not just using them for our own internal purposes.

## Context checked first

Today's LeadSource (`braveProviderKey.ts`, `leadSourceSearchAssist.ts`)
doesn't use a dedicated contact database at all — it's bring-your-own
Brave Search key, used to find a filed business's own website and
whatever contact info is publicly on it. The question this research
answers is whether a dedicated B2B contact/enrichment API would be a
legally clean upgrade or addition to that.

## The headline finding

Almost none of the major providers permit this out of the box. "Show
enrichment results to our own customers inside our product" reads to
most of these vendors as redistribution, and redistribution is the one
thing nearly every standard contract explicitly reserves for a
negotiated deal.

## Comparison

| Provider | Self-serve terms on showing data to your customers | Price (per 1,000, approx.) | Notes |
|---|---|---|---|
| **ZoomInfo** | Explicitly forbidden — contracts bar resale/sublicensing outright, with liquidated damages language ($2/record/third-party recipient) | $250–450 | Hardest "no" found |
| **Lusha** | Explicitly forbidden without written consent — "data brokers and third-party platforms may not embed, expose, or provide access to the Lusha API or Data... on their own product" | ~$90–120 | Clean "no" |
| **Apollo.io** | Internal business purposes only; distributing/reselling "Platform Generated Information" needs a separate Apollo Agreement | — | Possible via negotiated deal only |
| **Clearbit** | Terms actually have the exception we want — "authorized to... display data solely to end users via Your Application" — **but** standalone self-serve is gone; it's HubSpot Breeze Intelligence now, bundled into a HubSpot subscription | n/a standalone | Right shape, wrong packaging for us |
| **People Data Labs** | Ambiguous — one reading of standard terms allows showing data inside your product (not bulk resale); requires a call with their Data Consultant either way | — | Needs a direct legal confirmation, not just the docs |
| **Hunter.io** | Storing for your own stated purpose seems fine; bulk export/resale of individual-level data is explicitly excluded | — | Borderline depending on how "display" is framed |
| **Coresignal** | **Self-Service Subscription Agreement explicitly says:** "the Client is permitted to create derivative works using the Data and license such works to its clients" — this is the resale-to-customers right, in the *self-serve* contract, not a negotiated enterprise one. (Their separate Master Service Agreement, for bigger custom deals, is internal-use-only — don't confuse the two.) | ~$20/1k on the entry self-serve tier, down to ~$0.50/1k at the top custom tier | **Strongest finding in this research** |
| **FullEnrich** | Markets itself explicitly to "API Resellers"; no resale/white-label clause found in what could be retrieved — would need their sales team to confirm in writing | ~$55/1k for a verified work email | Promising positioning, unconfirmed terms |

## Recommendation

**Coresignal**, with one important caveat on top of the obvious "get
this in writing before building anything" one:

**Coverage for brand-new small businesses will be weak regardless of
provider.** Every one of these databases (Coresignal included) is built
from crawled public professional footprint — LinkedIn profiles, company
websites, historical web data. A business that filed with Sunbiz last
week has no footprint yet in any of them. This isn't a vendor-quality
problem, it's structural. The practical implication: a dedicated
contact API is a good *second layer* once there's a known name to look
up (an officer name from the Sunbiz filing itself, say), not a
replacement for the current Brave-search-based "find their own website"
approach, which is actually better suited to brand-new entities
precisely because it isn't relying on a pre-existing database.

**Before building anything on this:** confirm Coresignal's self-serve
resale clause directly with their sales/legal team in writing — this
research is working from a secondary summary of their agreement text,
not a from-scratch legal read of the primary document, and contract
versions here change (there's a 2023 MSA, a Dec 2024 MSA, and a
separate self-service agreement, each with different terms).

## Sources

- [Apollo.io Terms of Service - API](https://www.apollo.io/terms/api)
- [Apollo.io Terms of Service](https://www.apollo.io/terms)
- [Hunter.io Content Policy](https://hunter.io/transparency/content-policy)
- [Hunter.io Data Processing Agreement](https://hunter.io/data-processing-agreement)
- [People Data Labs API review - Frontal](https://frontal.so/gtm-apis/enrichment-apis/people-data-labs-api-review)
- [B2B Data API Resale Rights & Licensing 2026 - Explorium](https://www.explorium.ai/blog/data-for-gtm/b2b-data-api-resale-rights-licensing-what-product-builders-need-to-know-now-in-2026/)
- [Clearbit Terms of Service](https://edge.clearbit.com/terms)
- [Clearbit API in 2026 - DataMagnet](https://www.datamagnet.co/post/clearbit-api-2026/)
- [ZoomInfo Connector Agreement](https://assets.ctfassets.net/kyld7105l6mt/28WEZvJoWucn8jb7ig0Yjl/a681f6c5c8b8de3ec4f1bf061e0d7847/ZoomInfo_Connector_Agreement__8.6.2025_.pdf)
- [ZoomInfo Terms and Conditions - AeroLeads](https://aeroleads.com/blog/zoominfo-terms-conditions-key-clauses-buyer-should-read/)
- [Lusha Master Subscription Agreement](https://www.lusha.com/legal/master-subscription-agreement-aug25/)
- [Lusha API review - Frontal AI](https://frontal.so/gtm-apis/enrichment-apis/lusha-api-review)
- [Coresignal Self-Service Subscription Agreement](https://coresignal.com/terms-and-conditions-api-dashboard/)
- [Coresignal Master Service Agreement](https://coresignal.com/master-service-agreement)
- [Coresignal Pricing Explained - APIserpent](https://apiserpent.com/blog/coresignal-pricing-explained)
- [FullContact Services Agreement](https://www.fullcontact.com/?p=21102)
- [FullEnrich API Reseller Partners](https://fullenrich.com/partners/resellers)
- [FullEnrich Pricing](https://fullenrich.com/pricing)

## Decision (made)

**No paid contact provider for now.** LeadSource keeps selling on what
it already reliably has — new business filings, address, filing date,
and the business's own website once found — plus the existing
optional, owner-supplied Brave Search key for anyone who wants the
website-discovery enrichment path. No Coresignal (or any other vendor
from the comparison above) gets added, and no further legal
confirmation chase is needed right now.

**Revisit when paying customers actually ask for contact-level data**
(a name/email/phone on the filing, not just the business's own site) —
at that point, re-open this document rather than starting fresh, since
the vendor comparison, pricing, and the brand-new-entity coverage
caveat above will still apply.

## Decision points (original, now resolved — kept for the record)

1. Pursue a written confirmation from Coresignal's sales/legal team on
   the self-serve resale-to-clients clause before building anything.
2. Decide whether a dedicated contact API is worth adding at all given
   the structural coverage gap for brand-new entities — it would
   supplement, not replace, the current Brave-search approach.
