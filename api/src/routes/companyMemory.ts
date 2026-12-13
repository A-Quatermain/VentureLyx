/**
 * Venturelyx :: company memory — owner-facing CRUD, proposal approval,
 * version history, and the "paste a URL" onboarding fill. Business
 * logic lives in lib/companyMemory.ts; this file is the thin HTTP layer
 * over it, same split every other feature in this app uses.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit } from '../lib/auth.js';
import { slugify } from '../lib/slug.js';
import { HttpError, requireProvisioned } from '../plugins/context.js';
import {
  MEMORY_FIELDS, getCompanyMemory, saveOwnerEdit, directFillFromOnboarding,
  createProposal, listPendingProposals, resolveProposal, listVersions,
  getServiceAreaSummary, getCompetitorsSummary, type MemoryFields,
} from '../lib/companyMemory.js';
import { resolveAIContext, streamAI, logAiUsage } from '../lib/ai.js';

const memoryFieldsSchema = z.object(
  Object.fromEntries(MEMORY_FIELDS.map((f) => [f, z.string().max(4000).nullable().optional()])),
) as z.ZodType<MemoryFields>;

// Strips script/style blocks and tags down to visible text — good enough
// to hand a homepage to the model for drafting; this isn't trying to be
// a real HTML parser, just a quick way to not feed it raw markup.
export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

const DRAFT_SYSTEM_PROMPT = `You draft a business's "company memory" profile from its own website text.
Output ONLY a JSON object with these exact keys (every value a string, or null if the site doesn't say):
${MEMORY_FIELDS.map((f) => `"${f}"`).join(', ')}
Base every value strictly on what the page text actually says — never invent a price, hour, license, or claim that isn't there. If the page doesn't mention something, use null for that key. No markdown, no commentary, just the JSON object.`;

export async function draftMemoryFromText(
  orgId: string, orgName: string, pageText: string, ctx: Awaited<ReturnType<typeof resolveAIContext>>,
  logUsage: (entry: { provider: 'anthropic' | 'openai'; model: string; approxTokens: number }) => Promise<void>,
): Promise<MemoryFields> {
  let full = '';
  const gen = streamAI({
    orgId,
    feature: 'company_memory_fill',
    system: DRAFT_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: `Business name: ${orgName}\n\nHomepage text:\n${pageText.slice(0, 12000)}` }],
    maxTokens: 1500,
    providerPreference: ctx.providerPreference,
    clients: ctx.clients,
    modelOverride: ctx.modelOverride,
    onUsage: logUsage,
  });
  for await (const event of gen) {
    if (event.type === 'delta') full += event.text;
  }

  const jsonMatch = full.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new HttpError(502, 'The model did not return a usable draft — try again', 'draft_failed');
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonMatch[0]);
  } catch {
    throw new HttpError(502, 'The model returned malformed JSON — try again', 'draft_failed');
  }
  const fields: MemoryFields = {};
  for (const key of MEMORY_FIELDS) {
    const value = (parsed as Record<string, unknown>)[key];
    if (typeof value === 'string' && value.trim()) fields[key] = value.trim();
  }
  return fields;
}

export default async function companyMemoryRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireProvisioned);

  app.get('/company-memory', async (req) => {
    req.requireRole('viewer');
    const orgId = req.ctx.orgId!;
    return req.db(async (q) => {
      const [memory, serviceArea, competitors] = [
        await getCompanyMemory(q, orgId),
        await getServiceAreaSummary(q, orgId),
        await getCompetitorsSummary(q, orgId),
      ];
      return { memory, serviceArea, competitors };
    });
  });

  app.put('/company-memory', async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const orgId = req.ctx.orgId!;
    const fields = memoryFieldsSchema.parse(req.body);

    return req.db(async (q) => {
      const row = await saveOwnerEdit(q, orgId, sess.user_id, fields);
      await audit(q, {
        orgId, actorUser: sess.user_id, action: 'company_memory.updated',
        entityType: 'company_memory', entityId: orgId, ip: req.ip,
        diff: { fields: Object.keys(fields) },
      });
      return row;
    });
  });

  app.get('/company-memory/versions', async (req) => {
    req.requireRole('admin');
    return req.db((q) => listVersions(q, req.ctx.orgId!));
  });

  app.get('/company-memory/proposals', async (req) => {
    req.requireRole('admin');
    return req.db((q) => listPendingProposals(q, req.ctx.orgId!));
  });

  app.post('/company-memory/proposals/:id/approve', async (req, reply) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const orgId = req.ctx.orgId!;
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);

    const row = await req.db((q) => resolveProposal(q, orgId, id, sess.user_id, 'approved'));
    if (!row) return reply.callNotFound();
    await req.db((q) => audit(q, {
      orgId, actorUser: sess.user_id, action: 'company_memory.proposal_approved',
      entityType: 'company_memory_proposals', entityId: id, ip: req.ip,
    }));
    return row;
  });

  app.post('/company-memory/proposals/:id/reject', async (req, reply) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const orgId = req.ctx.orgId!;
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);

    const row = await req.db((q) => resolveProposal(q, orgId, id, sess.user_id, 'rejected'));
    if (!row) return reply.callNotFound();
    await req.db((q) => audit(q, {
      orgId, actorUser: sess.user_id, action: 'company_memory.proposal_rejected',
      entityType: 'company_memory_proposals', entityId: id, ip: req.ip,
    }));
    return { ok: true };
  });

  // Internal use (not exercised by a route handler here) — kept available
  // for whatever eventually generates proposals automatically (a crawl or
  // Growth Scan analysis pass), so that work only has to call this, not
  // reimplement proposal creation.
  app.post('/company-memory/proposals', async (req) => {
    req.requireRole('staff');
    const orgId = req.ctx.orgId!;
    const body = z.object({
      fields: memoryFieldsSchema,
      sourceFeature: z.string().min(1).max(100),
      reasoning: z.string().min(1).max(2000),
    }).parse(req.body);

    const id = await req.db((q) => createProposal(q, orgId, body.fields, body.sourceFeature, body.reasoning));
    return { id };
  });

  // "Paste a URL" onboarding fill — direct, no proposal gate, since a
  // brand-new org with no memory yet has nothing to protect. Refuses
  // outright if a memory row already exists (lib/companyMemory.ts's
  // directFillFromOnboarding throws for that) — editing an established
  // profile is always an owner edit or an approved proposal, never this.
  app.post('/company-memory/fill-from-url', async (req) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const orgId = req.ctx.orgId!;
    const { url } = z.object({ url: z.string().trim().url() }).parse(req.body);

    const existing = await req.db((q) => getCompanyMemory(q, orgId));
    if (existing) {
      throw new HttpError(409, 'This business already has a company memory — edit it directly instead', 'already_filled');
    }

    const orgName = await req.db((q) =>
      q.one<{ name: string }>(`SELECT name FROM organizations WHERE id = $1`, [orgId]).then((r) => r!.name));

    let html: string;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { 'User-Agent': 'Venturelyx/1.0' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      html = await res.text();
    } catch (err) {
      throw new HttpError(502, `Could not fetch that URL: ${err instanceof Error ? err.message : 'unknown error'}`, 'fetch_failed');
    }
    const pageText = htmlToText(html);
    if (pageText.length < 50) {
      throw new HttpError(422, 'That page had almost no readable text to draft from', 'empty_page');
    }

    const ctx = await req.db((q) => resolveAIContext(q, orgId, 'company_memory_fill'));
    if (ctx.capExceeded) {
      throw new HttpError(402, 'This month\'s AI spend cap is reached — raise it in Settings to continue', 'cap_exceeded');
    }

    const fields = await draftMemoryFromText(orgId, orgName, pageText, ctx, (entry) =>
      req.db((q) => logAiUsage(q, { orgId, feature: 'company_memory_fill', ...entry })));

    const row = await req.db(async (q) => {
      const saved = await directFillFromOnboarding(q, orgId, fields, sess.user_id);
      await audit(q, {
        orgId, actorUser: sess.user_id, action: 'company_memory.filled_from_url', ip: req.ip,
        diff: { url, fields: Object.keys(fields) },
      });
      return saved;
    });

    // Reuses the same real crawl pipeline Growth Scan's own self-service
    // signup kicks off (routes/growthScans.ts) — an INSERT into
    // seo_sites plus the same seo.crawl job_queue entry, picked up by the
    // SEO worker on its normal schedule. Fire-and-forget: the review
    // screen that follows doesn't wait on it, and the starter checklist's
    // "add a ScaleSEO site" step reads straight off seo_sites existing,
    // so this one action does double duty. Only ever runs once — skipped
    // outright if the org already has a site (a second paste-URL run is
    // impossible anyway, since directFillFromOnboarding above already
    // refused if memory exists, but an org that somehow added a site by
    // hand first must not get a second, unwanted one here).
    await req.db(async (q) => {
      const existingSite = await q.one(`SELECT 1 FROM seo_sites WHERE org_id = $1`, [orgId]);
      if (existingSite) return;

      let host: string;
      try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { host = url; }
      const baseSlug = slugify(host) || 'site';
      let key = baseSlug;
      if (await q.one(`SELECT 1 FROM seo_sites WHERE org_id = $1 AND key = $2`, [orgId, key])) {
        key = `${baseSlug}-${Math.random().toString(36).slice(2, 7)}`;
      }

      const site = await q.one<{ id: string }>(
        `INSERT INTO seo_sites (org_id, key, name, url, enabled, is_primary)
         VALUES ($1,$2,$3,$4,true,true) RETURNING id`,
        [orgId, key, host, url],
      );
      await q.exec(
        `INSERT INTO job_queue (org_id, kind, payload, dedupe_key, priority)
         VALUES ($1,'seo.crawl', jsonb_build_object('site_id',$2::text,'trigger','onboarding'),
                 'seo.crawl:' || $2::text, 50)
         ON CONFLICT DO NOTHING`,
        [orgId, site!.id],
      );
    });

    return row;
  });
}
