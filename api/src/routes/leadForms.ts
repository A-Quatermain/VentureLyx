/**
 * Venturelyx :: Operate > Forms — owner/staff side. Part 1 of the
 * 2026-12-24 brief. Sold as part of the existing Operate module, same
 * moduleGate call every other Operate surface uses — no new billable
 * module, no pricing change.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError, requireProvisioned } from '../plugins/context.js';
import { moduleGate } from '../lib/moduleAccess.js';
import { listForms, getForm, createForm, updateForm, getOrgSlug, BUILTIN_FIELD_KEYS, type FormField } from '../lib/leadForms.js';

const APP_BASE_URL = process.env.APP_BASE_URL ?? 'https://app.venturelyx.com';
const PUBLIC_API_BASE_URL = process.env.PUBLIC_API_BASE_URL ?? 'https://api.venturelyx.com/v1';

const fieldInput = z.object({
  key: z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]*$/, 'lowercase letters, numbers, underscore; must start with a letter').min(1).max(40),
  label: z.string().trim().min(1).max(100),
  type: z.enum(['text', 'textarea', 'select']),
  required: z.boolean().default(false),
  options: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
}).refine((f) => !BUILTIN_FIELD_KEYS.has(f.key), { message: `key collides with a built-in or reserved field (${[...BUILTIN_FIELD_KEYS].join(', ')})`, path: ['key'] })
  .refine((f) => f.type !== 'select' || (f.options && f.options.length > 0), { message: 'a select field needs at least one option', path: ['options'] });

function dedupeKeys(fields: FormField[]) {
  const seen = new Set<string>();
  for (const f of fields) {
    if (seen.has(f.key)) throw new HttpError(400, `Duplicate field key "${f.key}"`, 'duplicate_field_key');
    seen.add(f.key);
  }
}

const formInput = z.object({
  name: z.string().trim().min(1).max(120),
  fields: z.array(fieldInput).max(20).default([]),
  success_message: z.string().trim().min(1).max(500).optional(),
  redirect_url: z.string().trim().url().max(500).nullable().optional(),
  turnstile_enabled: z.boolean().optional(),
});

const formPatch = formInput.partial().extend({ status: z.enum(['active', 'disabled']).optional() });

function embedSnippets(orgSlug: string, formSlug: string, formName: string) {
  const hostedUrl = `${APP_BASE_URL.replace(/\/$/, '')}/f/${orgSlug}/${formSlug}`;
  const iframe = `<iframe src="${hostedUrl}" style="width:100%;border:0;min-height:480px" title="${formName.replace(/"/g, '&quot;')}"></iframe>`;
  const script = [
    `<div id="venturelyx-form-${formSlug}"></div>`,
    `<script src="${PUBLIC_API_BASE_URL.replace(/\/$/, '')}/embed/form.js" data-org="${orgSlug}" data-form="${formSlug}" data-target="venturelyx-form-${formSlug}" async></script>`,
  ].join('\n');
  return { hosted_url: hostedUrl, iframe, script };
}

export default async function leadFormsRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireProvisioned);
  app.addHook('preHandler', moduleGate('operate', false));

  app.get('/forms', async (req) => {
    req.requireRole('viewer');
    const { forms, orgSlug } = await req.db(async (q) => ({
      forms: await listForms(q, req.ctx.orgId!),
      orgSlug: await getOrgSlug(q, req.ctx.orgId!),
    }));
    return { forms: forms.map((f) => ({ ...f, ...embedSnippets(orgSlug, f.slug, f.name) })) };
  });

  app.get('/forms/:id', async (req) => {
    req.requireRole('viewer');
    const { id } = req.params as { id: string };
    const { form, orgSlug } = await req.db(async (q) => ({
      form: await getForm(q, req.ctx.orgId!, id),
      orgSlug: await getOrgSlug(q, req.ctx.orgId!),
    }));
    if (!form) throw new HttpError(404, 'Form not found', 'not_found');
    return { form: { ...form, ...embedSnippets(orgSlug, form.slug, form.name) } };
  });

  app.post('/forms', async (req, reply) => {
    req.requireRole('staff');
    const body = formInput.parse(req.body);
    dedupeKeys(body.fields);
    const { form, orgSlug } = await req.db(async (q) => ({
      form: await createForm(q, req.ctx.orgId!, {
        name: body.name, fields: body.fields, successMessage: body.success_message,
        redirectUrl: body.redirect_url, turnstileEnabled: body.turnstile_enabled,
      }),
      orgSlug: await getOrgSlug(q, req.ctx.orgId!),
    }));
    reply.code(201);
    return { form: { ...form, ...embedSnippets(orgSlug, form.slug, form.name) } };
  });

  app.patch('/forms/:id', async (req) => {
    req.requireRole('staff');
    const { id } = req.params as { id: string };
    const body = formPatch.parse(req.body);
    if (body.fields) dedupeKeys(body.fields);
    const { form, orgSlug } = await req.db(async (q) => ({
      form: await updateForm(q, req.ctx.orgId!, id, {
        name: body.name, fields: body.fields, successMessage: body.success_message,
        redirectUrl: body.redirect_url, turnstileEnabled: body.turnstile_enabled, status: body.status,
      }),
      orgSlug: await getOrgSlug(q, req.ctx.orgId!),
    }));
    if (!form) throw new HttpError(404, 'Form not found', 'not_found');
    return { form: { ...form, ...embedSnippets(orgSlug, form.slug, form.name) } };
  });
}
