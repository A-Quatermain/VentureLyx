-- Venturelyx :: speed-to-lead response tracking (docs/specs/speed-to-lead.md).
--
-- Set the first time the owner does any of: sends the auto-reply, marks
-- the lead as being worked (POST /operate/leads/:id/start-working),
-- moves its deal's stage, or opens the one-tap SMS draft. Nullable, no
-- backfill — existing leads (created before this shipped, or ones a
-- human has simply never responded to yet) stay null on purpose; a null
-- first_response_at IS "still waiting," not missing data.

ALTER TABLE parties
  ADD COLUMN first_response_at timestamptz,
  ADD COLUMN response_source   text; -- email_sent | marked_contacted | status_change | sms_draft_opened
