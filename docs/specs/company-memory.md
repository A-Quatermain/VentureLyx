# Venturelyx — Company memory (design)

**Status: approved, being built.** Field set and both decision points
finalized below; see `docs/specs/company-memory.md`'s own git history
for the original design-only version.

One shared, org-scoped, versioned profile that every AI feature reads
before it drafts anything — business name, services, service area,
ideal customers, voice/tone, pricing notes, competitors, differentiators,
past decisions/notes. Owner-editable; AI may propose updates but the
owner approves them.

## Don't duplicate what already exists

`organizations` already has `name`, `vertical`, `website_url`,
`service_area_mode`/`service_radius_miles`, and a `locations` table for
service-area cities. `catalog_items` already covers services offered
(with structured pricing). `seo_competitors` already covers
competitors. Company memory **references** those live, not a second
stale copy — this is also exactly what "competitors (link ScaleSEO's)"
and "link the existing service_area rather than duplicating it" ask
for. So the schema only holds what has nowhere else to live.

## Schema — `db/migrations/049_company_memory.sql`

```sql
-- One row per org: the current, live state.
CREATE TABLE company_memory (
  org_id                 uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  ideal_customers        text,
  voice_tone             text,
  pricing_notes          text,
  services_pricing       text,  -- services with typical prices, free text
  business_hours         text,
  contact_booking_link   text,
  licenses_certifications text,
  common_questions       text,  -- common customer questions/objections
  words_to_use_avoid     text,
  differentiators        text,
  notes                  text,
  version                integer NOT NULL DEFAULT 1,
  updated_at             timestamptz NOT NULL DEFAULT now(),
  updated_by             uuid REFERENCES users(id) ON DELETE SET NULL
);

-- Append-only history of every ACCEPTED change — the "who changed what."
CREATE TABLE company_memory_versions (
  id             bigserial PRIMARY KEY,
  org_id         uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  version        integer NOT NULL,
  snapshot       jsonb NOT NULL,        -- full field set at this version
  change_source  text NOT NULL CHECK (change_source IN ('owner', 'ai_proposed', 'onboarding_url')),
  changed_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, version)
);

-- AI-drafted edits awaiting the owner's yes/no — never written to
-- company_memory directly.
CREATE TABLE company_memory_proposals (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  proposed_fields jsonb NOT NULL,       -- only the fields it wants to change
  source_feature  text NOT NULL,        -- e.g. 'scaleseo_crawl', 'growth_scan', 'competitor_sync'
  reasoning       text NOT NULL,        -- why the model suggested this, shown to the owner
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  resolved_at     timestamptz,
  resolved_by     uuid REFERENCES users(id) ON DELETE SET NULL
);

CALL app.apply_tenant_rls(); -- same org-scoped RLS every other table gets
```

## Which AI endpoints change

All of them call `resolveAIContext()` (`lib/ai.ts`) today — that's the
one chokepoint to add a `companyMemory` fetch to, so every caller gets
it for free in the returned context object. Each route still needs its
own one-line change to splice the rendered block into its system
prompt:

`growth-strategist`, `metric-explanation` (Command Center, stay free —
memory still improves their quality), `seo-issue-fix`,
`seo-recommendations`, `competitor-critique`, `page-generation`,
`review-response`, `followup-assistant` (8 in `ai.ts`), and `grow.ts`'s
`sequence/generate` **and** `sequence/assist/stream` (2 separate
routes). **Ten call sites** (corrected from this doc's earlier "nine" —
`sequence/generate` and `sequence/assist/stream` are two distinct
routes, not one), one shared fetch.

## Owner-editable page

New route, `web/src/app/(app)/settings/company-memory/page.tsx`, linked
from a card on the main Settings page. Three sections:

1. **The editable fields** — plain text areas for ideal customers,
   voice/tone, pricing notes, services-with-typical-prices, business
   hours, contact/booking link, licenses/certifications, common
   questions/objections, words to use/avoid, differentiators, notes.
   Save writes directly to `company_memory` + appends a
   `company_memory_versions` row (`change_source='owner'`).
2. **Service area and competitors** — both read-only, pulled live
   (service area from `organizations`/`locations`, competitors from
   `seo_competitors`) with links to Settings' own service-area editor
   and the ScaleSEO Competitors tab respectively, to actually manage
   either one.
3. **Pending AI suggestions** — a list of `company_memory_proposals`
   where `status='pending'`, each showing the proposed field(s), the
   model's stated reasoning, and Accept/Reject buttons. Accept writes to
   `company_memory`, bumps `version`, appends a `company_memory_versions`
   row (`change_source='ai_proposed'`), and resolves the proposal.
4. A simple version history underneath — a flat list of past versions
   (who, when, source), expandable to see that version's full snapshot.
   No diff UI needed for a first pass.

## "Paste a URL" onboarding — decided: yes, direct-fill + review screen

Reuses the Growth Scan's existing crawl pipeline against the pasted URL,
then one LLM call over the crawled content drafting the free-text
fields. For a **brand-new org with no memory yet**, there's nothing to
protect by routing through the approval queue — pre-populate
`company_memory` directly (version 1, `change_source='onboarding_url'`)
rather than making the owner click through individual approvals on a
blank slate. Immediately after, show a **review screen**: "here's what
we filled in from your website — edit anything before continuing," the
same editable-fields UI as the owner's settings page, pre-populated,
with the owner able to correct anything before moving on. Every
subsequent AI-suggested *change* to an already-populated field still
goes through `company_memory_proposals` as designed above — the
direct-fill exception is only for the very first, blank-slate fill.

## Decisions (made)

1. **Field set, final:** ideal customers, voice/tone, pricing notes,
   services with typical prices, business hours, contact + booking
   link, licenses/certifications, common customer questions/objections,
   words to use/avoid, differentiators, notes. Service area is linked
   live, not duplicated into this table.
2. **Paste-a-URL onboarding:** yes — direct-fill for a brand-new org,
   followed by the review-and-edit screen described above.
