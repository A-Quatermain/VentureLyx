-- =============================================================================
-- 059_review_request_tracking.sql
--
-- "Ask for a review" (Reviews phase 1, see docs/help/modules/
-- get-more-google-reviews.md): one nullable timestamp on parties is enough
-- to enforce "one request per customer per 90 days" — the same shape as
-- `first_response_at` from 053_lead_response_tracking.sql, and for the same
-- reason: NULL means "never asked," not "asked a long time ago," so no
-- backfill is needed or correct. Everything else this feature needs already
-- exists: organizations.settings (jsonb) holds the Google review link the
-- same way it holds every other per-org toggle, and 007_reviews.sql's
-- `reviews` table was already built with phase-2 (a real Google Business
-- Profile sync) in mind — source_review_id, response_status — so there is
-- nothing to add there.
-- =============================================================================

BEGIN;

ALTER TABLE parties
  ADD COLUMN last_review_request_at timestamptz;

COMMIT;
