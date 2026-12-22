/**
 * Venturelyx :: Settings — business profile and AI configuration.
 *
 * Business-identity changes (name/website/industry/service area) and
 * anything touching AI provider keys or spend are gated at admin, one
 * grade above the OPERATE-SPEC.md default of staff for creating/editing —
 * these aren't day-to-day operational edits.
 */
import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { audit, encryptSecret, decryptSecret } from '../lib/auth.js';
import { estimateCost, KNOWN_MODELS } from '../lib/ai.js';
import { HttpError } from '../plugins/context.js';
import { moduleGate } from '../lib/moduleAccess.js';
import { hashIntakeKey } from './operateIntake.js';
import { DEFAULT_AUTO_REPLY_TEMPLATE } from '../lib/leadAutoReply.js';
import {
  testProviderKey, EMAIL_VERIFY_PROVIDERS, type EmailVerifyProviderKind,
} from '../lib/emailVerifyProviders.js';
import { testMetaIntegration } from '../lib/metaCapi.js';
import { normalizeGoogleReviewLink } from '../lib/reviewLink.js';
import { syncStripeCustomerName } from '../lib/stripe.js';

const businessProfileInput = z.object({
  name: z.string().trim().min(1).max(200),
  // For invoices/policies — distinct from name, the short label shown
  // everywhere else in the app. Empty string clears it back to null,
  // same "blank means unset" convention service_area already uses below.
  legal_name: z.string().trim().max(300).nullable().optional(),
  website_url: z.string().trim().url().nullable().optional(),
  vertical: z.string().trim().max(100).nullable().optional(),
  service_area: z.string().trim().max(200).nullable().optional(),
});

const productUrlInput = z.object({
  label: z.string().trim().min(1).max(60),
  url: z.string().trim().url(),
});

const growSenderProfileInput = z.object({
  // The brand/product name that reads on a "who is this from" glance —
  // {{sender_name}} — distinct from organizations.name, which is this
  // app's own label for the org (can be a longer legal-ish name like
  // "CampusPath Education" rather than the shorter "CampusPath" people
  // actually reply to).
  sender_name: z.string().trim().max(100).nullable().optional(),
  website_url: z.string().trim().url().nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  contact_email: z.string().trim().toLowerCase().email().nullable().optional(),
  // CAN-SPAM §7704(a)(5): a real physical postal address is legally
  // required in every commercial email, not optional metadata — free text
  // since it's rendered as-is into the unsubscribe footer, never parsed.
  mailing_address: z.string().trim().max(500).nullable().optional(),
  product_urls: z.array(productUrlInput).max(20).default([]),
}).refine(
  (body) => new Set(body.product_urls.map((p) => p.label)).size === body.product_urls.length,
  { message: 'Product labels must be unique — {{product_url:Label}} can only resolve to one URL.', path: ['product_urls'] },
);

const aiSettingsInput = z.object({
  providerPreference: z.enum(['auto', 'anthropic', 'openai']).optional(),
  spendCapMonthly: z.number().positive().nullable().optional(),
  modelOverrides: z
    .record(z.string(), z.object({ provider: z.enum(['anthropic', 'openai']), model: z.string() }).nullable())
    .optional(),
  // Per-agent cap, alongside the org-wide one above — null clears a feature's
  // cap back to "no cap," same convention as spendCapMonthly itself.
  featureSpendCaps: z.record(z.string(), z.number().positive().nullable()).optional(),
});

// docs/specs/speed-to-lead.md — {{business_name}} is the only placeholder
// for v1, substituted server-side in lib/leadAutoReply.ts.
const leadSettingsInput = z.object({
  instantAlertsEnabled: z.boolean().optional(),
  autoReplyEnabled: z.boolean().optional(),
  autoReplyTemplate: z.string().trim().min(1).max(2000).optional(),
  // null clears it back to "no threshold" (badge never shows) — same
  // clear-to-null convention as aiSettingsInput's spendCapMonthly.
  highValueThreshold: z.number().positive().nullable().optional(),
});

const metaIntegrationInput = z.object({
  datasetId: z.string().trim().min(1).max(100),
  accessToken: z.string().trim().min(20).max(1000).optional(), // optional = no-op, same convention as the ZeroBounce key PUT
  testEventCode: z.string().trim().max(100).nullable().optional(),
  mapLead: z.boolean().optional(),
  mapQualifiedLead: z.boolean().optional(),
  mapPurchase: z.boolean().optional(),
});

export default async function settingsRoutes(app: FastifyInstance) {

  // ---- Business profile ----------------------------------------------------
  // Same fields the onboarding wizard collects — an owner who skipped intake
  // (no website yet, filled in later) completes it here instead.
  app.get('/orgs/current', async (req) => {
    req.requireRole('viewer');
    return req.db((q) =>
      q.one(
        `SELECT id, name, legal_name, previous_name, website_url, vertical,
                settings->>'service_area' AS service_area
           FROM organizations WHERE id = app.current_org()`,
      ),
    );
  });

  app.patch('/orgs/current', async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const body = businessProfileInput.parse(req.body);

    return req.db(async (q) => {
      const before = await q.one<{ name: string; legal_name: string | null }>(
        `SELECT name, legal_name FROM organizations WHERE id = app.current_org()`,
      );
      const renamed = !!before && before.name !== body.name;

      // Saving this form at all is what "Confirm your business details"
      // (guided setup's step 2) means — merged on unconditionally, after
      // the service_area branch, not a separate "confirm" button.
      const org = await q.one(
        `UPDATE organizations
            SET name = $1, legal_name = $2, website_url = $3, vertical = $4,
                previous_name = CASE WHEN $6::boolean THEN organizations.name ELSE previous_name END,
                settings = (CASE WHEN $5::text IS NULL THEN settings - 'service_area'
                                 ELSE jsonb_set(settings, '{service_area}', to_jsonb($5::text), true) END)
                           || '{"setup_confirmed_profile": true}'::jsonb
          WHERE id = app.current_org()
        RETURNING id, name, legal_name, previous_name, website_url, vertical, settings->>'service_area' AS service_area`,
        [body.name, body.legal_name ?? null, body.website_url ?? null, body.vertical ?? null, body.service_area ?? null, renamed],
      );
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'orgs.update',
        entityType: 'organizations', entityId: req.ctx.orgId ?? undefined, ip: req.ip, diff: body,
      });

      let stripeSynced: boolean | null = null;
      if (renamed && before) {
        await audit(q, {
          orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'orgs.rename',
          entityType: 'organizations', entityId: req.ctx.orgId ?? undefined, ip: req.ip,
          diff: { before: before.name, after: body.name },
        });
        // Hard rule: never price/plan/subscription data — name/description
        // only. Never blocks the rename itself; a failure here is reported
        // back in the response, not thrown.
        const result = await syncStripeCustomerName(q, req.ctx.orgId!, body.name);
        stripeSynced = result.synced;
      }

      return { ...org, stripe_synced: stripeSynced };
    });
  });

  // ---- Grow sender profile ----------------------------------------------------
  // Website, phone, product links, and the physical mailing address
  // CAN-SPAM requires in every commercial email — resolved as
  // {{sender_website}}, {{sender_phone}}, {{product_url:<label>}}, and the
  // unsubscribe footer respectively (api/src/lib/growTemplate.ts,
  // routes/grow.ts). One row per org; a fresh org just reads back nulls
  // and an empty product list rather than a 404, same as the business
  // profile above.
  app.get('/grow/sender-profile', { preHandler: moduleGate('grow', false) }, async (req) => {
    req.requireRole('viewer');
    return req.db(async (q) => {
      const row = await q.one<{
        sender_name: string | null; website_url: string | null; phone: string | null;
        contact_email: string | null; mailing_address: string | null;
        product_urls: Array<{ label: string; url: string }>;
      }>(
        `SELECT sender_name, website_url, phone, contact_email, mailing_address, product_urls
           FROM grow_sender_profiles WHERE org_id = app.current_org()`,
      );
      return {
        sender_name: row?.sender_name ?? null,
        website_url: row?.website_url ?? null,
        phone: row?.phone ?? null,
        contact_email: row?.contact_email ?? null,
        mailing_address: row?.mailing_address ?? null,
        product_urls: row?.product_urls ?? [],
      };
    });
  });

  app.put('/grow/sender-profile', { preHandler: moduleGate('grow', false) }, async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const body = growSenderProfileInput.parse(req.body);

    return req.db(async (q) => {
      const profile = await q.one(
        `INSERT INTO grow_sender_profiles (org_id, sender_name, website_url, phone, contact_email, mailing_address, product_urls)
         VALUES (app.current_org(), $1, $2, $3, $4, $5, $6)
         ON CONFLICT (org_id) DO UPDATE
           SET sender_name = EXCLUDED.sender_name, website_url = EXCLUDED.website_url, phone = EXCLUDED.phone,
               contact_email = EXCLUDED.contact_email, mailing_address = EXCLUDED.mailing_address,
               product_urls = EXCLUDED.product_urls
         RETURNING sender_name, website_url, phone, contact_email, mailing_address, product_urls`,
        [
          body.sender_name ?? null, body.website_url ?? null, body.phone ?? null,
          body.contact_email ?? null, body.mailing_address ?? null, JSON.stringify(body.product_urls),
        ],
      );
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'grow_sender_profiles.update',
        entityType: 'grow_sender_profiles', ip: req.ip, diff: body,
      });
      return profile;
    });
  });

  // ---- AI configuration ------------------------------------------------------
  app.get('/settings/ai', async (req) => {
    req.requireRole('admin');

    return req.db(async (q) => {
      const row = await q.one<{ settings: Record<string, unknown> | null }>(
        `SELECT settings FROM organizations WHERE id = app.current_org()`,
      );
      const s = row?.settings ?? {};

      const connected = await q.rows<{ provider: string }>(
        `SELECT provider FROM integrations
          WHERE org_id = app.current_org() AND external_id = 'byo' AND status = 'connected'`,
      );

      const usageRows = await q.rows<{ feature: string; provider: string; model: string; approx_tokens: number }>(
        `SELECT feature, provider, model, approx_tokens FROM ai_usage
          WHERE org_id = app.current_org() AND created_at >= date_trunc('month', now())`,
      );

      const byFeature: Record<string, { calls: number; tokens: number; estimatedCost: number }> = {};
      let totalEstimatedCost = 0;
      for (const u of usageRows) {
        const cost = estimateCost(u.model, u.approx_tokens);
        totalEstimatedCost += cost;
        const bucket = byFeature[u.feature] ?? { calls: 0, tokens: 0, estimatedCost: 0 };
        bucket.calls += 1;
        bucket.tokens += u.approx_tokens;
        bucket.estimatedCost += cost;
        byFeature[u.feature] = bucket;
      }

      const pref = s.ai_provider;
      const cap = s.ai_spend_cap_monthly;
      return {
        providerPreference: pref === 'anthropic' || pref === 'openai' ? pref : 'auto',
        spendCapMonthly: typeof cap === 'number' ? cap : null,
        modelOverrides: s.ai_model_overrides ?? {},
        featureSpendCaps: s.ai_feature_spend_caps ?? {},
        connectedProviders: connected.map((c) => c.provider),
        hasSharedAnthropic: !!process.env.ANTHROPIC_API_KEY,
        hasSharedOpenai: !!process.env.OPENAI_API_KEY,
        knownModels: KNOWN_MODELS,
        usageThisMonth: { byFeature, totalEstimatedCost },
      };
    });
  });

  app.patch('/settings/ai', async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const body = aiSettingsInput.parse(req.body);

    return req.db(async (q) => {
      const current = await q.one<{ settings: Record<string, unknown> | null }>(
        `SELECT settings FROM organizations WHERE id = app.current_org()`,
      );
      // featureSpendCaps merges per-key (a PATCH naming one feature's cap
      // must not wipe out another feature's already-set cap) — same reason
      // modelOverrides already gets the whole map replaced, not merged: the
      // frontend always sends its full current map back, so a plain replace
      // is correct there; featureSpendCaps' frontend instead sends one key
      // at a time (see ai-team/page.tsx), so this one DOES need a merge.
      const existingFeatureCaps = (current?.settings?.ai_feature_spend_caps as Record<string, number | null>) ?? {};
      const mergedFeatureCaps = body.featureSpendCaps !== undefined
        ? { ...existingFeatureCaps, ...body.featureSpendCaps }
        : existingFeatureCaps;
      // null entries clear a cap back to "no cap" — strip them rather than
      // storing null forever, same as how an absent key already means that.
      const cleanedFeatureCaps = Object.fromEntries(
        Object.entries(mergedFeatureCaps).filter(([, v]) => v !== null && v !== undefined),
      );

      const merged = {
        ...(current?.settings ?? {}),
        ...(body.providerPreference !== undefined ? { ai_provider: body.providerPreference } : {}),
        ...(body.spendCapMonthly !== undefined ? { ai_spend_cap_monthly: body.spendCapMonthly } : {}),
        ...(body.modelOverrides !== undefined ? { ai_model_overrides: body.modelOverrides } : {}),
        ...(body.featureSpendCaps !== undefined ? { ai_feature_spend_caps: cleanedFeatureCaps } : {}),
      };
      await q.exec(`UPDATE organizations SET settings = $1 WHERE id = app.current_org()`, [JSON.stringify(merged)]);
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'settings.ai.update', ip: req.ip, diff: body,
      });
      return { ok: true };
    });
  });

  // ---- Speed-to-lead (docs/specs/speed-to-lead.md) --------------------------
  app.get('/settings/leads', async (req) => {
    req.requireRole('admin');

    return req.db(async (q) => {
      const row = await q.one<{ settings: Record<string, unknown> | null }>(
        `SELECT settings FROM organizations WHERE id = app.current_org()`,
      );
      const s = row?.settings ?? {};
      return {
        // Default ON / OFF per the spec — an org that's never touched
        // either setting gets alerts but not an auto-reply.
        instantAlertsEnabled: (s.lead_alerts_enabled as boolean | undefined) ?? true,
        autoReplyEnabled: (s.lead_auto_reply_enabled as boolean | undefined) ?? false,
        autoReplyTemplate: (s.lead_auto_reply_template as string | undefined) ?? DEFAULT_AUTO_REPLY_TEMPLATE,
        // null/absent = disabled — no dollar figure is a sane default
        // for every org, so this starts off rather than guessed.
        highValueThreshold: (s.high_value_budget_threshold as number | undefined) ?? null,
      };
    });
  });

  app.patch('/settings/leads', async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const body = leadSettingsInput.parse(req.body);

    return req.db(async (q) => {
      const current = await q.one<{ settings: Record<string, unknown> | null }>(
        `SELECT settings FROM organizations WHERE id = app.current_org()`,
      );
      const merged = {
        ...(current?.settings ?? {}),
        ...(body.instantAlertsEnabled !== undefined ? { lead_alerts_enabled: body.instantAlertsEnabled } : {}),
        ...(body.autoReplyEnabled !== undefined ? { lead_auto_reply_enabled: body.autoReplyEnabled } : {}),
        ...(body.autoReplyTemplate !== undefined ? { lead_auto_reply_template: body.autoReplyTemplate } : {}),
        ...(body.highValueThreshold !== undefined ? { high_value_budget_threshold: body.highValueThreshold } : {}),
      };
      await q.exec(`UPDATE organizations SET settings = $1 WHERE id = app.current_org()`, [JSON.stringify(merged)]);
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'settings.leads.update', ip: req.ip, diff: body,
      });
      return { ok: true };
    });
  });

  // ---- Appointments: service area notes shown on the public booking page
  // (Part 3 of the 2026-12-22 brief) — business hours and appointment
  // types have their own full CRUD in routes/appointments.ts; this one
  // free-text field is simple enough to live here instead, same org.
  // settings JSONB pattern as leads/reviews above.
  app.get('/settings/appointments', { preHandler: moduleGate('operate', false) }, async (req) => {
    req.requireRole('admin');
    return req.db(async (q) => {
      const row = await q.one<{ settings: Record<string, unknown> | null }>(
        `SELECT settings FROM organizations WHERE id = app.current_org()`,
      );
      return { serviceAreaNotes: (row?.settings?.appointment_service_area_notes as string | undefined) ?? null };
    });
  });

  const appointmentSettingsInput = z.object({ serviceAreaNotes: z.string().trim().max(1000).nullable() });

  app.put('/settings/appointments', { preHandler: moduleGate('operate', false) }, async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const { serviceAreaNotes } = appointmentSettingsInput.parse(req.body);

    return req.db(async (q) => {
      const current = await q.one<{ settings: Record<string, unknown> | null }>(
        `SELECT settings FROM organizations WHERE id = app.current_org()`,
      );
      const merged = {
        ...(current?.settings ?? {}),
        appointment_service_area_notes: serviceAreaNotes && serviceAreaNotes.length > 0 ? serviceAreaNotes : null,
      };
      await q.exec(`UPDATE organizations SET settings = $1 WHERE id = app.current_org()`, [JSON.stringify(merged)]);
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'settings.appointments.update', ip: req.ip,
        diff: { serviceAreaNotes },
      });
      return { ok: true };
    });
  });

  // ---- Reviews: Google review link (phase 1 — see docs/help/modules/
  // get-more-google-reviews.md) ------------------------------------------
  app.get('/settings/reviews', { preHandler: moduleGate('reviews', false) }, async (req) => {
    req.requireRole('admin');
    return req.db(async (q) => {
      const row = await q.one<{ settings: Record<string, unknown> | null }>(
        `SELECT settings FROM organizations WHERE id = app.current_org()`,
      );
      return { googleReviewUrl: (row?.settings?.google_review_url as string | undefined) ?? null };
    });
  });

  const reviewSettingsInput = z.object({ googleReviewLink: z.string().trim().max(500).nullable() });

  app.put('/settings/reviews', { preHandler: moduleGate('reviews', false) }, async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const { googleReviewLink } = reviewSettingsInput.parse(req.body);

    // Clearing it (an org "may have none", per the brief) is always
    // allowed; a non-empty value must normalize to a real Google link.
    let url: string | null = null;
    if (googleReviewLink && googleReviewLink.trim()) {
      const result = normalizeGoogleReviewLink(googleReviewLink);
      if (!result.ok) throw new HttpError(400, result.error, 'invalid_input');
      url = result.url;
    }

    return req.db(async (q) => {
      const current = await q.one<{ settings: Record<string, unknown> | null }>(
        `SELECT settings FROM organizations WHERE id = app.current_org()`,
      );
      const merged = { ...(current?.settings ?? {}), google_review_url: url };
      await q.exec(`UPDATE organizations SET settings = $1 WHERE id = app.current_org()`, [JSON.stringify(merged)]);
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'settings.reviews.update', ip: req.ip, diff: { googleReviewUrl: url },
      });
      return { googleReviewUrl: url };
    });
  });

  // Bring-your-own provider keys. Stored the same way every other
  // credential in this app is (integrations.credential_enc/iv/tag, AES-256-GCM
  // via VAULT_KEY) — never returned by any GET, only a connected/disconnected
  // status.
  app.put('/settings/ai/keys/:provider', async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const { provider } = z.object({ provider: z.enum(['anthropic', 'openai']) }).parse(req.params);
    const { apiKey } = z.object({ apiKey: z.string().trim().min(20).max(300) }).parse(req.body);

    const { enc, iv, tag } = encryptSecret(apiKey);
    const displayName = provider === 'anthropic' ? 'Anthropic (own key)' : 'OpenAI (own key)';

    return req.db(async (q) => {
      await q.exec(
        `INSERT INTO integrations (org_id, provider, external_id, display_name, status,
                                    credential_enc, credential_iv, credential_tag)
         VALUES (app.current_org(), $1, 'byo', $2, 'connected', $3, $4, $5)
         ON CONFLICT (org_id, provider, external_id) DO UPDATE
           SET status = 'connected', display_name = $2,
               credential_enc = $3, credential_iv = $4, credential_tag = $5`,
        [provider, displayName, enc, iv, tag],
      );
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: `settings.ai_key.${provider}.set`, ip: req.ip,
      });
      return { ok: true, provider };
    });
  });

  app.delete('/settings/ai/keys/:provider', async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const { provider } = z.object({ provider: z.enum(['anthropic', 'openai']) }).parse(req.params);

    return req.db(async (q) => {
      const deleted = await q.one(
        `DELETE FROM integrations
          WHERE org_id = app.current_org() AND provider = $1 AND external_id = 'byo'
        RETURNING id`,
        [provider],
      );
      if (!deleted) throw new HttpError(404, 'No key connected for this provider', 'not_found');
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: `settings.ai_key.${provider}.remove`, ip: req.ip,
      });
      return { ok: true };
    });
  });

  // ---- Bring-your-own email verification key (Part A: provider interface) --
  // Shared by Grow (verify-on-import) and LeadSource (enrichment) — one
  // card, three possible providers (ZeroBounce, MillionVerifier,
  // NeverBounce; lib/emailVerifyProviders.ts). An org may save a key for
  // more than one provider at once; `active` says which one Grow/LeadSource
  // actually call. Owner-only, same reasoning as the Brave Search key
  // (leadsource.ts): this is a billing-relevant external credential, not a
  // day-to-day operational setting. Never returns a plaintext key.
  const PROVIDER_PARAM = z.object({ provider: z.enum(['zerobounce', 'millionverifier', 'neverbounce']) });

  // Overview: every provider's saved-key status (or null) plus which one is
  // active, in one round trip — the Settings card renders all three from
  // this alone.
  app.get('/settings/email-verify', async (req) => {
    req.requireRole('owner');
    return req.db(async (q) => {
      const org = await q.one<{ settings: Record<string, unknown> | null }>(
        `SELECT settings FROM organizations WHERE id = app.current_org()`,
      );
      const active = (org?.settings?.email_verify_active_provider as string | undefined) ?? 'zerobounce';
      const rows = await q.rows<{
        provider: EmailVerifyProviderKind; key_last4: string; status: string;
        last_credits: number | null; last_tested_at: string | null; last_error: string | null; created_at: string;
      }>(
        `SELECT provider, key_last4, status, last_credits, last_tested_at, last_error, created_at
           FROM email_verify_provider_keys
          WHERE org_id = app.current_org() AND revoked_at IS NULL`,
      );
      const byProvider = new Map(rows.map((r) => [r.provider, r]));
      return {
        activeProvider: active,
        providers: Object.fromEntries(EMAIL_VERIFY_PROVIDERS.map((p) => [p, byProvider.get(p) ?? null])),
      };
    });
  });

  // Which saved key Grow/LeadSource actually use. Refuses to activate a
  // provider with no usable (non-revoked, non-invalid) key saved — picking
  // one silently doing nothing because there's no key behind it would be a
  // confusing dead end.
  app.put('/settings/email-verify/active', async (req) => {
    req.requireRole('owner');
    const sess = req.requireAuth();
    const { provider } = PROVIDER_PARAM.parse(req.body);

    return req.db(async (q) => {
      const row = await q.one<{ id: string }>(
        `SELECT id FROM email_verify_provider_keys
          WHERE org_id = app.current_org() AND provider = $1 AND revoked_at IS NULL AND status != 'invalid'`,
        [provider],
      );
      if (!row) throw new HttpError(400, `Save a working ${provider} key before making it active.`, 'invalid_input');
      await q.exec(
        `UPDATE organizations SET settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{email_verify_active_provider}', to_jsonb($1::text))
          WHERE id = app.current_org()`,
        [provider],
      );
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'settings.email_verify.set_active', ip: req.ip,
        diff: { provider },
      });
      return { ok: true };
    });
  });

  // apiKey is optional — an omitted/blank value is a no-op (same as the
  // admin SMTP card's "leave blank to keep current password"), not a wipe.
  // There's no other field on this form, so a blank submit only ever
  // happens when the owner clicks Save without typing a new key; silently
  // doing nothing is correct there, not an error.
  app.put('/settings/email-verify/providers/:provider', async (req) => {
    req.requireRole('owner');
    const sess = req.requireAuth();
    const { provider } = PROVIDER_PARAM.parse(req.params);
    const { apiKey } = z.object({ apiKey: z.string().trim().min(10).max(300).optional() }).parse(req.body);
    if (!apiKey) return { ok: true };

    const { enc, iv, tag } = encryptSecret(apiKey);
    const last4 = apiKey.slice(-4);

    return req.db(async (q) => {
      await q.exec(
        `INSERT INTO email_verify_provider_keys (org_id, provider, key_enc, key_iv, key_tag, key_last4, created_by)
         VALUES (app.current_org(), $6, $1, $2, $3, $4, $5)
         ON CONFLICT (org_id, provider) WHERE revoked_at IS NULL DO UPDATE SET
           key_enc = $1, key_iv = $2, key_tag = $3, key_last4 = $4,
           status = 'untested', last_credits = NULL, last_tested_at = NULL, last_error = NULL,
           created_by = $5, created_at = now()`,
        [enc, iv, tag, last4, sess.user_id, provider],
      );
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'settings.email_verify_key.save', ip: req.ip,
        diff: { provider, key_last4: last4 },
      });
      return { ok: true };
    });
  });

  app.post('/settings/email-verify/providers/:provider/test', async (req) => {
    req.requireRole('owner');
    const sess = req.requireAuth();
    const { provider } = PROVIDER_PARAM.parse(req.params);

    const row = await req.db((q) =>
      q.one<{ key_enc: Buffer; key_iv: Buffer; key_tag: Buffer }>(
        `SELECT key_enc, key_iv, key_tag FROM email_verify_provider_keys
          WHERE org_id = app.current_org() AND provider = $1 AND revoked_at IS NULL`,
        [provider],
      ),
    );
    if (!row) throw new HttpError(404, 'No key saved yet for this provider', 'not_found');

    const plain = decryptSecret(row.key_enc, row.key_iv, row.key_tag);
    const { result, detail, credits } = await testProviderKey(provider, plain);

    return req.db(async (q) => {
      await q.exec(
        `UPDATE email_verify_provider_keys SET status = $1, last_credits = $2, last_tested_at = now(), last_error = $3
          WHERE org_id = app.current_org() AND provider = $4 AND revoked_at IS NULL`,
        [result, credits, detail, provider],
      );
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'settings.email_verify_key.test', ip: req.ip,
        diff: { provider, result },
      });
      return { result, detail, credits };
    });
  });

  app.delete('/settings/email-verify/providers/:provider', async (req) => {
    req.requireRole('owner');
    const sess = req.requireAuth();
    const { provider } = PROVIDER_PARAM.parse(req.params);

    return req.db(async (q) => {
      const row = await q.one<{ id: string }>(
        `UPDATE email_verify_provider_keys SET revoked_at = now()
          WHERE org_id = app.current_org() AND provider = $1 AND revoked_at IS NULL
        RETURNING id`,
        [provider],
      );
      if (!row) throw new HttpError(404, 'No key saved yet for this provider', 'not_found');
      // De-activate if this was the active provider — never leave
      // email_verify_active_provider pointing at a key that no longer
      // exists (getActiveEmailVerifyProvider's own lookup would just
      // silently return null, but the Settings UI would still show it
      // "selected" with nothing behind it).
      const org = await q.one<{ settings: Record<string, unknown> | null }>(
        `SELECT settings FROM organizations WHERE id = app.current_org()`,
      );
      if (((org?.settings?.email_verify_active_provider as string | undefined) ?? 'zerobounce') === provider) {
        await q.exec(
          `UPDATE organizations SET settings = (coalesce(settings, '{}'::jsonb) - 'email_verify_active_provider')
            WHERE id = app.current_org()`,
        );
      }
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'settings.email_verify_key.remove', ip: req.ip,
        diff: { provider },
      });
      return { ok: true };
    });
  });

  // ---- Meta Pixel + Conversions API (058_meta_capi_high_value_leads.sql) ---
  // Admin-gated like the operate intake keys below — a credential, but not
  // a billing-relevant one (ZeroBounce/AI keys above are owner-only because
  // they bill the org directly; Meta's ad spend is on Meta's own side).
  // Never returns the access token itself, same posture as every other
  // vault-encrypted credential in this app.
  app.get('/settings/integrations/meta-capi', async (req) => {
    req.requireRole('admin');
    return req.db((q) =>
      q.one(
        `SELECT dataset_id, access_token_last4, test_event_code,
                map_lead, map_qualified_lead, map_purchase,
                status, last_tested_at, last_error, created_at
           FROM meta_capi_integrations WHERE org_id = app.current_org()`,
      ),
    );
  });

  // accessToken omitted/blank is a no-op on the token itself (same "leave
  // blank to keep current" convention as the ZeroBounce key) but every
  // other field (dataset id, test code, mapping toggles) still saves — so
  // this also covers "just flip a toggle" without re-pasting the token.
  app.put('/settings/integrations/meta-capi', async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const body = metaIntegrationInput.parse(req.body);

    return req.db(async (q) => {
      const existing = await q.one<{ id: string; access_token_enc: Buffer; access_token_iv: Buffer; access_token_tag: Buffer; access_token_last4: string }>(
        `SELECT id, access_token_enc, access_token_iv, access_token_tag, access_token_last4
           FROM meta_capi_integrations WHERE org_id = app.current_org()`,
      );
      if (!body.accessToken && !existing) {
        throw new HttpError(400, 'An access token is required to connect Meta for the first time', 'missing_token');
      }

      const token = body.accessToken
        ? encryptSecret(body.accessToken)
        : { enc: existing!.access_token_enc, iv: existing!.access_token_iv, tag: existing!.access_token_tag };
      const last4 = body.accessToken ? body.accessToken.slice(-4) : existing!.access_token_last4;

      await q.exec(
        `INSERT INTO meta_capi_integrations
           (org_id, dataset_id, access_token_enc, access_token_iv, access_token_tag, access_token_last4,
            test_event_code, map_lead, map_qualified_lead, map_purchase, created_by)
         VALUES (app.current_org(), $1, $2, $3, $4, $5, $6,
                 COALESCE($7, true), COALESCE($8, true), COALESCE($9, true), $10)
         ON CONFLICT (org_id) DO UPDATE SET
           dataset_id = $1, access_token_enc = $2, access_token_iv = $3, access_token_tag = $4,
           access_token_last4 = $5, test_event_code = $6,
           map_lead = COALESCE($7, meta_capi_integrations.map_lead),
           map_qualified_lead = COALESCE($8, meta_capi_integrations.map_qualified_lead),
           map_purchase = COALESCE($9, meta_capi_integrations.map_purchase),
           -- A dataset id, token, or test code swap invalidates whatever
           -- status/error the old credential left behind; a pure toggle
           -- flip (accessToken omitted) leaves status alone since nothing
           -- that "Test key" actually exercises changed.
           status = CASE WHEN $11 THEN 'untested' ELSE meta_capi_integrations.status END,
           last_error = CASE WHEN $11 THEN NULL ELSE meta_capi_integrations.last_error END,
           updated_at = now()`,
        [
          body.datasetId, token.enc, token.iv, token.tag, last4, body.testEventCode ?? null,
          body.mapLead ?? null, body.mapQualifiedLead ?? null, body.mapPurchase ?? null, sess.user_id,
          !!body.accessToken,
        ],
      );
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'settings.meta_capi.save', ip: req.ip,
        diff: { datasetId: body.datasetId, tokenReplaced: !!body.accessToken },
      });
      return { ok: true };
    });
  });

  app.post('/settings/integrations/meta-capi/test', async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();

    const row = await req.db((q) =>
      q.one<{ dataset_id: string; access_token_enc: Buffer; access_token_iv: Buffer; access_token_tag: Buffer; test_event_code: string | null }>(
        `SELECT dataset_id, access_token_enc, access_token_iv, access_token_tag, test_event_code
           FROM meta_capi_integrations WHERE org_id = app.current_org()`,
      ),
    );
    if (!row) throw new HttpError(404, 'No Meta integration saved yet', 'not_found');

    const token = decryptSecret(row.access_token_enc, row.access_token_iv, row.access_token_tag);
    const { ok, detail } = await testMetaIntegration(row.dataset_id, token, row.test_event_code);

    return req.db(async (q) => {
      await q.exec(
        `UPDATE meta_capi_integrations SET status = $1, last_error = $2, last_tested_at = now()
          WHERE org_id = app.current_org()`,
        [ok ? 'ok' : 'error', detail],
      );
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'settings.meta_capi.test', ip: req.ip, diff: { ok },
      });
      return { ok, detail };
    });
  });

  app.delete('/settings/integrations/meta-capi', async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();

    return req.db(async (q) => {
      const deleted = await q.one(`DELETE FROM meta_capi_integrations WHERE org_id = app.current_org() RETURNING id`);
      if (!deleted) throw new HttpError(404, 'No Meta integration saved yet', 'not_found');
      await audit(q, { orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'settings.meta_capi.remove', ip: req.ip });
      return { ok: true };
    });
  });

  // ---- Operate intake keys ---------------------------------------------
  // The raw key is returned exactly once, in this response — never again,
  // not even to the owner who created it. Admin-gated: this is a
  // credential, same grade as an AI provider key above.
  app.post('/settings/operate/intake-keys', async (req, reply) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const { label } = z.object({ label: z.string().trim().min(1).max(100) }).parse(req.body);

    const rawKey = `vxik_${randomBytes(24).toString('base64url')}`;
    const keyPrefix = rawKey.slice(0, 12);

    return req.db(async (q) => {
      const row = await q.one<{ id: string }>(
        `INSERT INTO operate_intake_keys (org_id, key_hash, key_prefix, label, created_by)
         VALUES (app.current_org(), $1, $2, $3, $4)
         RETURNING id`,
        [hashIntakeKey(rawKey), keyPrefix, label, sess.user_id],
      );
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'settings.operate_intake_key.create',
        entityType: 'operate_intake_keys', entityId: row!.id, ip: req.ip, diff: { label, key_prefix: keyPrefix },
      });
      reply.status(201);
      return { id: row!.id, key: rawKey, key_prefix: keyPrefix, label };
    });
  });

  app.get('/settings/operate/intake-keys', async (req) => {
    req.requireRole('admin');
    return req.db((q) =>
      q.rows(
        `SELECT id, label, key_prefix, created_at, last_used_at, revoked_at
           FROM operate_intake_keys WHERE org_id = app.current_org() ORDER BY created_at DESC`,
      ),
    );
  });

  app.post('/settings/operate/intake-keys/:id/revoke', async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);

    return req.db(async (q) => {
      const key = await q.one<{ id: string; label: string }>(
        `UPDATE operate_intake_keys SET revoked_at = now()
          WHERE id = $1 AND revoked_at IS NULL RETURNING id, label`,
        [id],
      );
      if (!key) throw new HttpError(404, 'Key not found or already revoked', 'not_found');
      await audit(q, {
        orgId: req.ctx.orgId, actorUser: sess.user_id, action: 'settings.operate_intake_key.revoke',
        entityType: 'operate_intake_keys', entityId: id, ip: req.ip, diff: { label: key.label },
      });
      return { ok: true };
    });
  });
}
