/**
 * Venturelyx :: hosted lead forms — CRUD side. routes/leadForms.ts
 * (authenticated, Operate > Forms) and routes/publicForms.ts (the
 * hosted page + embed, no session) both read through here. Field names
 * stay snake_case throughout, matching every other Operate response
 * (AppointmentType etc.) rather than auth's own camelCase convention.
 */
import { LIVE_ORG_STATUSES } from './orgStatus.js';
import { randomBytes } from 'node:crypto';
import type { Querier } from './db.js';
import { slugify } from './slug.js';
import { RESERVED_DETAIL_KEYS } from './leadIntake.js';

// The four fields every hosted form always shows, plus every key
// lib/leadIntake.ts's recordLeadSubmission() treats as a first-class
// column rather than free-form `details` — a custom field reusing one
// of those (e.g. a form's own "budget" field) would have its value
// silently stripped by that function's own reserved-key handling.
export const BUILTIN_FIELD_KEYS = new Set(['name', 'email', 'phone', 'message', ...RESERVED_DETAIL_KEYS]);

export interface FormField {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'select';
  required: boolean;
  options?: string[];
}

export interface LeadForm {
  id: string;
  slug: string;
  name: string;
  fields: FormField[];
  success_message: string;
  redirect_url: string | null;
  turnstile_enabled: boolean;
  status: 'active' | 'disabled';
  created_at: string;
  updated_at: string;
}

const FORM_COLUMNS = `id, slug, name, fields, success_message, redirect_url, turnstile_enabled, status, created_at, updated_at`;

export async function getOrgSlug(q: Querier, orgId: string): Promise<string> {
  const row = await q.one<{ slug: string }>(`SELECT slug FROM organizations WHERE id = $1`, [orgId]);
  return row!.slug;
}

export async function listForms(q: Querier, orgId: string): Promise<Array<LeadForm & { submission_count: number }>> {
  const rows = await q.rows<LeadForm & { submission_count: string }>(
    `SELECT f.${FORM_COLUMNS.replace(/, /g, ', f.')},
            COALESCE((SELECT count(*) FROM operate_intake_log l WHERE l.form_id = f.id), 0) AS submission_count
       FROM lead_forms f
      WHERE f.org_id = $1
      ORDER BY f.created_at DESC`,
    [orgId],
  );
  return rows.map((r) => ({ ...r, submission_count: Number(r.submission_count) }));
}

export async function getForm(q: Querier, orgId: string, id: string): Promise<LeadForm | null> {
  return q.one<LeadForm>(`SELECT ${FORM_COLUMNS} FROM lead_forms WHERE id = $1 AND org_id = $2`, [id, orgId]);
}

async function uniqueSlug(q: Querier, orgId: string, base: string): Promise<string> {
  const baseSlug = slugify(base) || 'form';
  const collision = await q.one(`SELECT 1 FROM lead_forms WHERE org_id = $1 AND slug = $2`, [orgId, baseSlug]);
  if (!collision) return baseSlug;
  return `${baseSlug}-${randomBytes(3).toString('hex')}`;
}

export async function createForm(q: Querier, orgId: string, input: {
  name: string; fields: FormField[]; successMessage?: string; redirectUrl?: string | null; turnstileEnabled?: boolean;
}): Promise<LeadForm> {
  const slug = await uniqueSlug(q, orgId, input.name);
  const row = await q.one<LeadForm>(
    `INSERT INTO lead_forms (org_id, slug, name, fields, success_message, redirect_url, turnstile_enabled)
     VALUES ($1, $2, $3, $4::jsonb, COALESCE($5, 'Thanks! We''ll be in touch shortly.'), $6, COALESCE($7, false))
     RETURNING ${FORM_COLUMNS}`,
    [orgId, slug, input.name, JSON.stringify(input.fields), input.successMessage ?? null, input.redirectUrl ?? null, input.turnstileEnabled ?? null],
  );
  return row!;
}

export async function updateForm(q: Querier, orgId: string, id: string, patch: {
  name?: string; fields?: FormField[]; successMessage?: string; redirectUrl?: string | null;
  turnstileEnabled?: boolean; status?: 'active' | 'disabled';
}): Promise<LeadForm | null> {
  return q.one<LeadForm>(
    `UPDATE lead_forms SET
        name = COALESCE($3, name),
        fields = COALESCE($4::jsonb, fields),
        success_message = COALESCE($5, success_message),
        redirect_url = CASE WHEN $6::boolean THEN $7 ELSE redirect_url END,
        turnstile_enabled = COALESCE($8, turnstile_enabled),
        status = COALESCE($9, status),
        updated_at = now()
      WHERE id = $1 AND org_id = $2
      RETURNING ${FORM_COLUMNS}`,
    [
      id, orgId, patch.name ?? null, patch.fields ? JSON.stringify(patch.fields) : null, patch.successMessage ?? null,
      'redirectUrl' in patch, patch.redirectUrl ?? null, patch.turnstileEnabled ?? null, patch.status ?? null,
    ],
  );
}

// --- public side (no org context — resolved by org slug + form slug) ----

export interface PublicLeadForm {
  org_name: string;
  form_id: string;
  name: string;
  fields: FormField[];
  success_message: string;
  redirect_url: string | null;
  turnstile_enabled: boolean;
}

export async function resolvePublicForm(
  q: Querier, orgSlug: string, formSlug: string,
): Promise<{ orgId: string; highValueThreshold: number | undefined; form: PublicLeadForm } | null> {
  const row = await q.one<LeadForm & { org_id: string; org_name: string; org_settings: Record<string, unknown> | null }>(
    `SELECT f.${FORM_COLUMNS.replace(/, /g, ', f.')}, o.id AS org_id, o.name AS org_name, o.settings AS org_settings
       FROM lead_forms f
       JOIN organizations o ON o.id = f.org_id
      WHERE o.slug = $1 AND f.slug = $2 AND f.status = 'active'
        AND o.deleted_at IS NULL AND o.status IN ${LIVE_ORG_STATUSES}`,
    [orgSlug, formSlug],
  );
  if (!row) return null;
  return {
    orgId: row.org_id,
    highValueThreshold: row.org_settings?.high_value_budget_threshold as number | undefined,
    form: {
      org_name: row.org_name, form_id: row.id, name: row.name, fields: row.fields,
      success_message: row.success_message, redirect_url: row.redirect_url, turnstile_enabled: row.turnstile_enabled,
    },
  };
}
