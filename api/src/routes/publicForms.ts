/**
 * Venturelyx :: hosted lead forms — public side. No session, no org
 * context yet (same shape as routes/publicBooking.ts and
 * routes/operateIntake.ts: org identity resolves from the URL itself).
 * Separate file from routes/leadForms.ts for the same reason
 * publicBooking.ts is split from appointments.ts — that file's
 * moduleGate preHandler would wrongly gate a route that by definition
 * runs before any org is known.
 *
 * A submission here goes through lib/leadIntake.ts's
 * recordLeadSubmission() — the exact same path routes/operateIntake.ts's
 * bearer-key callers use, per the brief's own wording.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { withPlatform } from '../lib/db.js';
import { HttpError } from '../plugins/context.js';
import { checkRateLimit } from '../lib/redis.js';
import { resolvePublicForm, BUILTIN_FIELD_KEYS, type FormField } from '../lib/leadForms.js';
import { recordLeadSubmission } from '../lib/leadIntake.js';
import { isTurnstileConfigured, turnstileSiteKey, verifyTurnstile } from '../lib/turnstile.js';

const PUBLIC_API_BASE_URL = process.env.PUBLIC_API_BASE_URL ?? 'https://api.venturelyx.com/v1';

function validateCustomFields(fields: FormField[], values: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const field of fields) {
    const raw = values[field.key];
    const value = typeof raw === 'string' ? raw.trim() : raw;
    if (field.required && (value === undefined || value === null || value === '')) {
      throw new HttpError(400, `"${field.label}" is required`, 'missing_field');
    }
    if (value === undefined || value === null || value === '') continue;
    if (typeof value !== 'string') {
      throw new HttpError(400, `"${field.label}" must be text`, 'invalid_field');
    }
    if (field.type === 'select' && field.options && !field.options.includes(value)) {
      throw new HttpError(400, `"${field.label}" must be one of the offered choices`, 'invalid_field');
    }
    clean[field.key] = value.slice(0, 2000);
  }
  return clean;
}

export default async function publicFormsRoutes(app: FastifyInstance) {
  app.get('/public/forms/:orgSlug/:formSlug', async (req) => {
    const { orgSlug, formSlug } = req.params as { orgSlug: string; formSlug: string };
    const allowed = await checkRateLimit(`public_form_view:${req.ip}`, 60, 60);
    if (!allowed) throw new HttpError(429, 'Too many requests — try again shortly.', 'rate_limited');

    const resolved = await withPlatform((q) => resolvePublicForm(q, orgSlug, formSlug));
    if (!resolved) throw new HttpError(404, 'Form not found', 'not_found');

    return {
      org: { name: resolved.form.org_name },
      form: {
        name: resolved.form.name, fields: resolved.form.fields, success_message: resolved.form.success_message,
        redirect_url: resolved.form.redirect_url,
      },
      turnstile_site_key: resolved.form.turnstile_enabled ? turnstileSiteKey() : null,
    };
  });

  const submitInput = z.object({
    name: z.string().trim().min(1).max(200),
    email: z.string().trim().toLowerCase().email().max(320),
    phone: z.string().trim().max(40).optional(),
    message: z.string().trim().max(2000).optional(),
    fields: z.record(z.string(), z.unknown()).optional(),
    // Client-generated once per page load, resent on a retry — the
    // dedup key into operate_intake_log (see lib/leadIntake.ts's header).
    submission_id: z.string().trim().min(1).max(100),
    // Hidden field a real visitor never fills in; see
    // routes/operateIntake.ts's own honeypot comment for the same reasoning.
    website: z.string().trim().max(200).optional(),
    turnstile_token: z.string().trim().max(4000).optional(),
  });

  app.post('/public/forms/:orgSlug/:formSlug', async (req) => {
    const { orgSlug, formSlug } = req.params as { orgSlug: string; formSlug: string };
    const allowed = await checkRateLimit(`public_form_submit:${req.ip}`, 10, 60 * 60);
    if (!allowed) throw new HttpError(429, 'Too many submissions — try again later.', 'rate_limited');

    const body = submitInput.parse(req.body);
    const resolved = await withPlatform((q) => resolvePublicForm(q, orgSlug, formSlug));
    if (!resolved) throw new HttpError(404, 'Form not found', 'not_found');

    if (resolved.form.turnstile_enabled && isTurnstileConfigured()) {
      const passed = await verifyTurnstile(body.turnstile_token, req.ip);
      if (!passed) throw new HttpError(400, 'Verification failed — please try again.', 'turnstile_failed');
    }

    const customValues = validateCustomFields(
      resolved.form.fields.filter((f) => !BUILTIN_FIELD_KEYS.has(f.key)),
      body.fields ?? {},
    );

    const result = await recordLeadSubmission(resolved.orgId, resolved.highValueThreshold, {
      name: body.name, email: body.email, phone: body.phone,
      reference: `form:${resolved.form.form_id}:${body.submission_id}`,
      details: customValues,
      honeypot: body.website,
      source: `Lead form: ${resolved.form.name}`,
      alertMessage: body.message ?? null,
      eventId: randomUUID(),
      formId: resolved.form.form_id,
    }, (err, context) => req.log.error({ err }, context));

    return {
      ok: true,
      success_message: resolved.form.success_message,
      redirect_url: resolved.form.redirect_url,
      created: result.created,
    };
  });

  // Served from the API (not web) so a form embedded on an org's own
  // website only ever points at one host, independent of which app
  // domain the hosted /f page itself lives on.
  app.get('/embed/form.js', async (_req, reply) => {
    reply.header('content-type', 'application/javascript; charset=utf-8');
    reply.header('cache-control', 'public, max-age=300');
    // helmet's same-origin default makes browsers refuse to load this
    // script on the customer sites it exists for.
    reply.header('cross-origin-resource-policy', 'cross-origin');
    reply.send(embedScript(PUBLIC_API_BASE_URL.replace(/\/$/, '')));
  });
}

function embedScript(apiBase: string): string {
  // Deliberately dependency-free, ES5-ish — this runs on arbitrary
  // third-party sites with no build step and no control over what else
  // is loaded on the page.
  return `(function () {
  var scripts = document.querySelectorAll('script[data-org][data-form][data-target]');
  for (var i = 0; i < scripts.length; i++) mount(scripts[i]);

  function mount(tag) {
    var org = tag.getAttribute('data-org');
    var form = tag.getAttribute('data-form');
    var target = document.getElementById(tag.getAttribute('data-target'));
    if (!target) return;
    target.innerHTML = '<p>Loading…</p>';

    fetch('${apiBase}/public/forms/' + org + '/' + form)
      .then(function (r) { if (!r.ok) throw new Error('not found'); return r.json(); })
      .then(function (data) { render(target, org, form, data); })
      .catch(function () { target.innerHTML = '<p>This form is unavailable right now.</p>'; });
  }

  function el(tagName, attrs, children) {
    var e = document.createElement(tagName);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    (children || []).forEach(function (c) { e.appendChild(c); });
    return e;
  }

  function field(name, label, type, required, options) {
    var wrap = el('div', { style: 'margin-bottom:12px' });
    wrap.appendChild(el('label', { style: 'display:block;font:14px sans-serif;margin-bottom:4px' }, [document.createTextNode(label + (required ? ' *' : ''))]));
    var input;
    if (type === 'textarea') {
      input = el('textarea', { name: name, rows: '4', style: 'width:100%;box-sizing:border-box;padding:8px;font:14px sans-serif' });
    } else if (type === 'select') {
      input = el('select', { name: name, style: 'width:100%;box-sizing:border-box;padding:8px;font:14px sans-serif' });
      input.appendChild(el('option', { value: '' }, [document.createTextNode('')]));
      (options || []).forEach(function (o) { input.appendChild(el('option', { value: o }, [document.createTextNode(o)])); });
    } else {
      input = el('input', { name: name, type: type === 'email' ? 'email' : 'text', style: 'width:100%;box-sizing:border-box;padding:8px;font:14px sans-serif' });
    }
    if (required) input.required = true;
    wrap.appendChild(input);
    return wrap;
  }

  function loadTurnstile(cb) {
    if (window.turnstile) { cb(); return; }
    var s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
    s.async = true;
    s.onload = cb;
    document.head.appendChild(s);
  }

  function render(target, org, formSlug, data) {
    target.innerHTML = '';
    var form = el('form', { style: 'font-family:sans-serif' });
    form.appendChild(field('name', 'Name', 'text', true));
    form.appendChild(field('email', 'Email', 'email', true));
    form.appendChild(field('phone', 'Phone', 'text', false));
    form.appendChild(field('message', 'Message', 'textarea', false));
    (data.form.fields || []).forEach(function (f) {
      form.appendChild(field('fields.' + f.key, f.label, f.type, f.required, f.options));
    });
    var honeypot = el('input', { type: 'text', name: 'website', tabindex: '-1', autocomplete: 'off', style: 'position:absolute;left:-9999px' });
    form.appendChild(honeypot);
    var submissionId = el('input', { type: 'hidden', name: 'submission_id', value: String(Date.now()) + '-' + Math.random().toString(36).slice(2) });
    form.appendChild(submissionId);
    if (data.turnstile_site_key) {
      var widget = el('div', { class: 'cf-turnstile', 'data-sitekey': data.turnstile_site_key, style: 'margin-bottom:12px' });
      form.appendChild(widget);
      loadTurnstile(function () {});
    }
    var button = el('button', { type: 'submit', style: 'padding:10px 18px;font:14px sans-serif;cursor:pointer' }, [document.createTextNode('Submit')]);
    form.appendChild(button);
    var status = el('p', { style: 'font:14px sans-serif' });
    target.appendChild(form);
    target.appendChild(status);

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      button.disabled = true;
      var fd = new FormData(form);
      var payload = { fields: {} };
      fd.forEach(function (value, key) {
        if (key === 'cf-turnstile-response') payload.turnstile_token = value;
        else if (key.indexOf('fields.') === 0) payload.fields[key.slice(7)] = value;
        else payload[key] = value;
      });
      fetch('${apiBase}/public/forms/' + org + '/' + formSlug, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
        .then(function (res) {
          if (!res.ok) throw new Error(res.body.error || 'Something went wrong.');
          if (res.body.redirect_url) { window.location.href = res.body.redirect_url; return; }
          target.innerHTML = '';
          target.appendChild(el('p', { style: 'font:14px sans-serif' }, [document.createTextNode(res.body.success_message)]));
        })
        .catch(function (err) {
          button.disabled = false;
          status.textContent = err.message || 'Something went wrong. Please try again.';
        });
    });
  }
})();`;
}
