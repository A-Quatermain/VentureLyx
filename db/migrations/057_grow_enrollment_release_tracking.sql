-- Venturelyx :: 057_grow_enrollment_release_tracking
--
-- growScheduler.ts's dueEnrollments() gains a send-time verdict guard:
-- an enrollment only sends if its contact's email_verify_verdict is
-- 'valid', OR the enrollment was explicitly released (the "Release
-- held" button on the campaign page, routes/grow.ts). That override
-- needs its own record -- who released it, when, and why -- distinct
-- from the audit_log entry (which logs the bulk action, not a
-- per-enrollment fact the scheduler itself can check without a join
-- through audit_log by actor/time, which isn't a stable query to run
-- on every scheduler tick).
--
-- Nullable, no backfill: an enrollment that's never been released has
-- all three null, which is exactly "not released."

BEGIN;

ALTER TABLE grow_enrollments
  ADD COLUMN released_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN released_at     timestamptz,
  ADD COLUMN released_reason text;

COMMIT;
