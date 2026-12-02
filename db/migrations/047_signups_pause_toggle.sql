-- Venturelyx :: 047_signups_pause_toggle
--
-- Emergency kill switch for new self-serve signups (POST /auth/register,
-- POST /orgs), same shape as 025_payment_gate_toggle.sql's
-- payment_gate_enabled: a platform_settings row, cached briefly, flippable
-- from the admin UI with no redeploy needed.
--
-- Shipped and turned ON immediately: a brand-new self-serve org currently
-- gets full access to every billable module for free (organizations.modules
-- defaults to '{}', and the missing-key default for operate/scaleseo/grow/
-- reviews is "enabled" — see lib/moduleAccess.ts). This pauses new
-- signups while that default is flipped to disabled and the existing orgs
-- that must keep access get an explicit grant. Turn signups_paused back to
-- false once that fix has shipped.

BEGIN;

INSERT INTO platform_settings (key, value) VALUES
  ('signups_paused', 'true'::jsonb)
ON CONFLICT (key) DO NOTHING;

COMMIT;
