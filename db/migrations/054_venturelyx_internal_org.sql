-- Venturelyx :: seed Venturelyx's own internal organization.
--
-- Resolves the gap flagged in docs/specs/speed-to-lead.md's "Deliberately
-- out of scope" section: a Growth Scan prospect org (routes/growthScans.ts)
-- is throwaway and has no real membership, so there was nowhere to send an
-- owner alert when someone unlocked a scan report with their email. This
-- gives the growth-scan unlock flow a real org to record that lead under —
-- one with a real `operate` membership (owner = alan@venturelyx.com, the
-- only is_platform_staff=true user today) — so the existing
-- sendInstantLeadAlert/leadAlert.ts machinery just works unmodified.
--
-- Safe to run on any environment: the org is created unconditionally; the
-- owner membership only gets inserted if a matching platform-staff user
-- actually exists (it won't on a fresh/staging seed with no such user yet).

BEGIN;

INSERT INTO organizations (slug, name, website_url, status, modules)
VALUES ('venturelyx', 'Venturelyx', 'https://venturelyx.com', 'active', '{"operate": true}'::jsonb)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO memberships (org_id, user_id, role, accepted_at)
SELECT o.id, u.id, 'owner', now()
  FROM organizations o, users u
 WHERE o.slug = 'venturelyx' AND u.is_platform_staff = true
ON CONFLICT (org_id, user_id) DO NOTHING;

COMMIT;
