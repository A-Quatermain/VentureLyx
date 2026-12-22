-- Venturelyx :: 069_data_export_and_org_deletion
--
-- PART 1 of the data-export/account-deletion brief (2026-12-22):
--   - Owner self-service "Export all data" (org_data_exports)
--   - Owner self-service "Delete organization": typed-name confirm,
--     Stripe subscription cancel-only, 30-day soft-delete grace with
--     restore, then permanent purge
--   - Member-level "Delete my account" needs no new table — users and
--     memberships already have everything it touches (users.deleted_at
--     has existed since 001_platform_core.sql and nothing has ever set
--     it; this is the first feature that does)
--
-- organizations.deleted_at is the same story as users.deleted_at — it
-- has existed since 001_platform_core.sql (with an index already
-- prepped: "CREATE INDEX ON organizations (status) WHERE deleted_at IS
-- NULL") but nothing has ever set it; the only existing delete path
-- (lib/orgDelete.ts, staff-only) does a hard DELETE FROM organizations
-- instead. This migration finally gives deleted_at a writer: the owner
-- self-service flow sets it to start the 30-day grace window, instead
-- of deleting the row outright. purge_at is when a daily sweep
-- (api/src/scripts/purgeDeletedOrgs.ts) is allowed to call the existing
-- deleteOrganization() for real — same hard-delete code the staff tool
-- already uses, reused rather than duplicated.
--
-- org_restore_tokens follows password_reset_tokens' exact shape
-- (022_transactional_email.sql) for the same reason: a soft-deleted
-- org's members have every session revoked immediately (so the
-- deletion can't be casually undone by just staying logged in), so
-- undoing it has to work the same way a locked-out password reset
-- does — a single-use, time-limited, emailed token, checked with no
-- login required.

BEGIN;

ALTER TABLE organizations
  ADD COLUMN purge_at             timestamptz,
  ADD COLUMN delete_requested_by  uuid REFERENCES users(id) ON DELETE SET NULL;

CREATE TABLE org_data_exports (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id               uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  requested_by         uuid REFERENCES users(id) ON DELETE SET NULL,
  status               text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  object_key           text,              -- MinIO key, set once the ZIP is built
  download_token_hash  text,              -- sha256 of the one-time download token, set once the ZIP is built
  expires_at           timestamptz,       -- download link expiry (also the MinIO object's own cleanup point)
  error                text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  finished_at          timestamptz
);
CREATE INDEX ON org_data_exports (org_id, created_at DESC);
-- One in-flight export per org at a time — matches job_queue's own
-- dedupe_key convention (see api/src/worker/growWorker.ts's export pass).
CREATE UNIQUE INDEX org_data_exports_one_inflight_idx
  ON org_data_exports (org_id) WHERE status IN ('queued', 'running');

CREATE TABLE org_restore_tokens (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON org_restore_tokens (org_id);

-- org_data_exports IS meaningfully tenant-scoped (an owner lists their
-- own org's export history) — normal per-org policy via the shared
-- procedure, same as every other org_id table. Must run BEFORE the
-- org_restore_tokens override just below: apply_tenant_rls() sweeps
-- every table with an org_id column (org_restore_tokens included) and
-- unconditionally replaces any existing policy named tenant_isolation
-- — confirmed live against email_log, whose own staff-only policy
-- (022_transactional_email.sql) was silently overwritten the same way
-- because that migration called this procedure LAST. Calling it here,
-- first, means the staff-only policy below is the one left standing.
CALL app.apply_tenant_rls();

-- org_restore_tokens is looked up by hashed token alone (no org context
-- yet — that's exactly what the lookup resolves), same reasoning as
-- password_reset_tokens: staff-only RLS, queried via withPlatform. Must
-- come AFTER apply_tenant_rls() above, not before — see its comment.
DROP POLICY IF EXISTS tenant_isolation ON org_restore_tokens;
CREATE POLICY tenant_isolation ON org_restore_tokens USING (app.is_staff()) WITH CHECK (app.is_staff());

COMMIT;
