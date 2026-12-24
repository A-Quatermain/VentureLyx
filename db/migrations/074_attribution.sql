-- Venturelyx :: 074_attribution
--
-- First-touch UTM attribution (Part 4 of the 2026-12-24 brief): captured
-- client-side on an org's owner's very first visit (web/src/lib/
-- attribution.ts, never overwritten once set) and sent up once, at the
-- moment POST /orgs actually creates the org — "signup" in the brief's
-- own wording, not the earlier /auth/register step, since that step
-- creates a user with no business yet and nothing to attribute.

BEGIN;

ALTER TABLE organizations
  ADD COLUMN utm_source   text,
  ADD COLUMN utm_medium   text,
  ADD COLUMN utm_campaign text;

COMMIT;
