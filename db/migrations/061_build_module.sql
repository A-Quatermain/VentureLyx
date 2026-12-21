-- =============================================================================
-- 061_build_module.sql
--
-- Build module v1 — see docs/specs/build-module.md. Company memory already
-- exists (049_company_memory.sql); this adds the one new table the daily
-- cycle and Approval Inbox need: a proposed-action queue. `signals` /
-- `growth_opportunities` (002_business_graph.sql) were considered and not
-- reused — their status vocabulary ('open'/'accepted'/'in_progress'/
-- 'done'/'dismissed') doesn't have a clean "snoozed" or "sent via which
-- channel" concept, and growth_opportunities itself is one of the five
-- *inputs* to this table, not a stand-in for it.
--
-- dedupe_key ('{kind}:{entity_id}') plus the partial unique index below is
-- what keeps a nightly re-run from proposing the same lead/review/deal/
-- opportunity twice while an earlier proposal for it is still open
-- (status IN ('proposed','snoozed')) — it can only be proposed again once
-- that one is resolved (sent/rejected/expired) or its snooze has passed.
-- =============================================================================

BEGIN;

CREATE TABLE build_actions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind            text NOT NULL
    CHECK (kind IN ('lead_followup', 'review_request', 'review_reply', 'deal_followup', 'growth_scan_fix')),
  entity_type     text NOT NULL,
  entity_id       uuid NOT NULL,
  reason          text NOT NULL,
  channel         text CHECK (channel IN ('email', 'sms')),
  draft_subject   text,
  draft_body      text,
  status          text NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed', 'approved', 'rejected', 'snoozed', 'sent', 'expired')),
  snoozed_until   timestamptz,
  dedupe_key      text NOT NULL,
  proposed_at     timestamptz NOT NULL DEFAULT now(),
  resolved_at     timestamptz,
  resolved_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX build_actions_dedupe_open_idx ON build_actions (org_id, dedupe_key)
  WHERE status IN ('proposed', 'snoozed');
CREATE INDEX ON build_actions (org_id, status, proposed_at DESC);

CALL app.apply_tenant_rls();

COMMIT;
