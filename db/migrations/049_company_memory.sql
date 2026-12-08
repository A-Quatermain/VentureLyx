-- Venturelyx :: 049_company_memory
--
-- One shared, org-scoped, versioned company profile every AI feature
-- reads before it drafts anything. Deliberately does NOT duplicate what
-- already exists: organizations.name/vertical/website_url/
-- service_area_mode/service_radius_miles, the locations table, and
-- seo_competitors all stay the single source of truth for those facts —
-- this schema only holds what has nowhere else to live. See
-- docs/specs/company-memory.md for the full design and decision record.
--
-- company_memory: one row per org, the current live state. Owner edits
-- write here directly; AI-proposed changes go through
-- company_memory_proposals instead and only land here once approved.
--
-- company_memory_versions: append-only history of every ACCEPTED change
-- (owner edit, approved AI proposal, or the one-time onboarding direct-
-- fill) — "who changed what, and when."
--
-- company_memory_proposals: AI-drafted edits awaiting the owner's
-- yes/no. Never written to company_memory directly — the one exception
-- (a brand-new org's first-ever "paste a URL" fill) writes straight to
-- company_memory with change_source='onboarding_url' instead of
-- creating a proposal, since there's nothing to protect on a blank
-- slate; every subsequent AI suggestion for an org that already has a
-- memory row still goes through this table.

BEGIN;

CREATE TABLE company_memory (
  org_id                   uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  ideal_customers          text,
  voice_tone               text,
  pricing_notes            text,
  services_pricing         text,  -- services with typical prices, free text
  business_hours           text,
  contact_booking_link     text,
  licenses_certifications  text,
  common_questions         text,  -- common customer questions/objections
  words_to_use_avoid       text,
  differentiators          text,
  notes                    text,
  version                  integer NOT NULL DEFAULT 1,
  updated_at               timestamptz NOT NULL DEFAULT now(),
  updated_by               uuid REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE company_memory_versions (
  id             bigserial PRIMARY KEY,
  org_id         uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  version        integer NOT NULL,
  snapshot       jsonb NOT NULL,
  change_source  text NOT NULL CHECK (change_source IN ('owner', 'ai_proposed', 'onboarding_url')),
  changed_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, version)
);

CREATE TABLE company_memory_proposals (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  proposed_fields jsonb NOT NULL,
  source_feature  text NOT NULL,
  reasoning       text NOT NULL,
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  resolved_at     timestamptz,
  resolved_by     uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX company_memory_proposals_pending_idx ON company_memory_proposals (org_id, created_at) WHERE status = 'pending';

CALL app.apply_tenant_rls();

COMMIT;
