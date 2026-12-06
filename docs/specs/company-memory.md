# Venturelyx — Company memory (design)

DESIGN ONLY — nothing in this document has been built, pending explicit
go-ahead. Grounded in what already exists in the codebase; no code
changes accompany it.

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
competitors. Company memory should **reference** those live, not fork a
second stale copy — this is also exactly what "competitors (link
ScaleSEO's)" is asking for. So the new schema only needs to hold what
has nowhere else to live: ideal customers, voice/tone, qualitative
pricing notes (distinct from `catalog_items.unit_price`),
differentiators, and the free-text notes/decisions log.

## Schema — `db/migrations/049_company_memory.sql`

```sql
-- One row per org: the current, live state.
CREATE TABLE company_memory (
  org_id            uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  ideal_customers   text,
  voice_tone        text,
  pricing_notes     text,
  differentiators   text,
  notes             text,
  version           integer NOT NULL DEFAULT 1,
  updated_at        timestamptz NOT NULL DEFAULT now(),
  updated_by        uuid REFERENCES users(id) ON DELETE SET NULL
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
`review-response`, `followup-assistant`, and `grow.ts`'s
`sequence/generate` + `sequence/assist/stream`. Nine call sites, one
shared fetch.

## Owner-editable page

New route, `web/src/app/(app)/settings/company-memory/page.tsx`, linked
from a card on the main Settings page. Three sections:

1. **The editable fields** — plain text areas for ideal customers,
   voice/tone, pricing notes, differentiators, notes. Save writes
   directly to `company_memory` + appends a `company_memory_versions`
   row (`change_source='owner'`).
2. **Competitors** — read-only, pulled live from `seo_competitors` with
   a link to the ScaleSEO Competitors tab to actually manage them.
3. **Pending AI suggestions** — a list of `company_memory_proposals`
   where `status='pending'`, each showing the proposed field(s), the
   model's stated reasoning, and Accept/Reject buttons. Accept writes to
   `company_memory`, bumps `version`, appends a `company_memory_versions`
   row (`change_source='ai_proposed'`), and resolves the proposal.
4. A simple version history underneath — a flat list of past versions
   (who, when, source), expandable to see that version's full snapshot.
   No diff UI needed for a first pass.

## "Paste a URL" onboarding

Reuses the Growth Scan's existing crawl pipeline against the pasted URL,
then one LLM call over the crawled content drafting ideal
customers/voice-tone/differentiators. One special case worth calling
out: for a **brand-new org with no memory yet**, there's nothing to
protect by routing through the approval queue — pre-populate
`company_memory` directly (version 1, `change_source='onboarding_url'`)
rather than making the owner click through four individual approvals on
a blank slate. Every subsequent AI-suggested *change* to an
already-populated field still goes through `company_memory_proposals`
as designed above.

## Decision points (summary)

1. Confirm the field set (ideal customers, voice/tone, pricing notes,
   differentiators, notes) is complete, or if anything should be added/
   dropped before the migration is written.
2. Confirm the approval-gate exception for brand-new orgs during
   "paste a URL" onboarding (auto-populate directly rather than queueing
   proposals) is the right first-run behavior.
