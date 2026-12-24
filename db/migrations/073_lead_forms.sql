-- Venturelyx :: 073_lead_forms
--
-- PART 1 of the 2026-12-24 brief: hosted lead forms + embed. Per-org,
-- tenant-scoped like every other Operate table — apply_tenant_rls()
-- covers it below, no special-casing needed.
--
-- fields is the org's own custom fields beyond the built-in four (name,
-- email, phone, message), e.g. budget/service/timeline as dropdowns:
-- [{ key, label, type: 'text'|'textarea'|'select', required, options? }].
-- Validated at the API layer (routes/leadForms.ts), not with a jsonb
-- CHECK — the shape is a product decision that's easiest to evolve in
-- code, same reasoning appointment_types' own simple columns vs this
-- table's jsonb: forms need genuinely open-ended custom fields,
-- appointment types don't.
--
-- Turnstile is per-form (an org might want it on one public-facing form
-- but not an internal one) and env-gated at the platform level
-- (TURNSTILE_SECRET_KEY/TURNSTILE_SITE_KEY) the same "dormant until
-- configured" way Part 4's OAuth sign-in was — turnstile_enabled here
-- just means "use it if it's configured," never a per-org key.

BEGIN;

CREATE TABLE lead_forms (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  slug             text NOT NULL,
  name             text NOT NULL,
  fields           jsonb NOT NULL DEFAULT '[]'::jsonb,
  success_message  text NOT NULL DEFAULT 'Thanks! We''ll be in touch shortly.',
  redirect_url     text,
  turnstile_enabled boolean NOT NULL DEFAULT false,
  status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, slug)
);

CALL app.apply_tenant_rls();

-- Traces a hosted-form submission back to its form, for the submission
-- count shown in Operate > Forms. Null for routes/operateIntake.ts's
-- bearer-key submissions, which have no form at all.
ALTER TABLE operate_intake_log ADD COLUMN form_id uuid REFERENCES lead_forms(id) ON DELETE SET NULL;
CREATE INDEX operate_intake_log_form_id_idx ON operate_intake_log (form_id) WHERE form_id IS NOT NULL;

COMMIT;
