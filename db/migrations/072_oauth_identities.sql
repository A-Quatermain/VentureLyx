-- Venturelyx :: 072_oauth_identities
--
-- PART 4 of the standing brief (2026-12-22): sign in with Google/Microsoft
-- (code only — see api/src/lib/oauth.ts's header for what "code only"
-- means here), with account-linking by verified email.
--
-- User-level, not org-level — a person's Google/Microsoft identity isn't
-- scoped to one business, same reasoning as users/sessions themselves —
-- so this intentionally has no org_id column and apply_tenant_rls()'s own
-- "every table with an org_id column" sweep never touches it. RLS is
-- staff-only, queried exclusively via withPlatform (api/src/lib/oauth.ts),
-- same pattern as password_reset_tokens/org_restore_tokens: a lookup by
-- (provider, provider_user_id) has no org context to scope it to in the
-- first place, since it runs before any session exists.
--
-- No oauth_states table: the one value that must survive the redirect
-- round trip to the provider and back (the PKCE code_verifier, plus the
-- CSRF state itself) lives in a short-lived httpOnly cookie instead
-- (routes/oauth.ts) — it only ever needs to survive a few minutes inside
-- one browser, which is exactly what a cookie is for, and it means no
-- new table that would need its own pruning job just for that.

BEGIN;

CREATE TABLE oauth_identities (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider         text NOT NULL CHECK (provider IN ('google','microsoft')),
  provider_user_id text NOT NULL,
  -- The email this identity carried at the moment it was linked — not
  -- kept in sync with a later email change on either side. Audit trail
  -- for "why did this identity get attached to this user," not a live
  -- contact field (users.email is that).
  email_at_link    citext NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_user_id)
);
CREATE INDEX ON oauth_identities (user_id);

ALTER TABLE oauth_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE oauth_identities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON oauth_identities USING (app.is_staff()) WITH CHECK (app.is_staff());

COMMIT;
