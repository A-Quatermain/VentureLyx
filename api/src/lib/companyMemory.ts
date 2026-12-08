/**
 * Venturelyx :: company memory — the shared, org-scoped, versioned
 * profile every AI feature reads before it drafts anything. Schema:
 * db/migrations/049_company_memory.sql. Design record:
 * docs/specs/company-memory.md.
 *
 * Deliberately does NOT store service area or competitors — those live
 * in organizations/locations and seo_competitors respectively, and this
 * module reads them live (getServiceAreaSummary/getCompetitorsSummary)
 * rather than forking a second, driftable copy.
 *
 * Scope note: this module builds the full owner-edit / proposal-approval
 * / versioning infrastructure and the render-for-AI-prompt function.
 * It does NOT include an automatic background job that generates
 * proposals from a ScaleSEO crawl or Growth Scan — createProposal() is
 * here and fully wired (routes/companyMemory.ts exposes it), but nothing
 * calls it automatically yet. That's a separate, larger piece of work
 * (an AI analysis pass over crawl data) left for when it's actually
 * wanted.
 */
import type { Querier } from './db.js';

export const MEMORY_FIELDS = [
  'ideal_customers', 'voice_tone', 'pricing_notes', 'services_pricing',
  'business_hours', 'contact_booking_link', 'licenses_certifications',
  'common_questions', 'words_to_use_avoid', 'differentiators', 'notes',
] as const;
export type MemoryField = (typeof MEMORY_FIELDS)[number];
export type MemoryFields = Partial<Record<MemoryField, string | null>>;

const FIELD_LABELS: Record<MemoryField, string> = {
  ideal_customers: 'Ideal customers',
  voice_tone: 'Voice and tone',
  pricing_notes: 'Pricing notes',
  services_pricing: 'Services and typical prices',
  business_hours: 'Business hours',
  contact_booking_link: 'Contact / booking link',
  licenses_certifications: 'Licenses and certifications',
  common_questions: 'Common customer questions and objections',
  words_to_use_avoid: 'Words to use / avoid',
  differentiators: 'Differentiators',
  notes: 'Notes',
};

export interface CompanyMemoryRow extends MemoryFields {
  org_id: string;
  version: number;
  updated_at: string;
  updated_by: string | null;
}

export async function getCompanyMemory(q: Querier, orgId: string): Promise<CompanyMemoryRow | null> {
  return q.one<CompanyMemoryRow>(`SELECT * FROM company_memory WHERE org_id = $1`, [orgId]);
}

/** Upsert: merges `fields` onto whatever's already there (a field left
 *  out of `fields` keeps its current value; explicit null clears it),
 *  bumps version, and appends the resulting full snapshot to
 *  company_memory_versions. Used by both the owner's direct save and
 *  the approved-proposal / onboarding-direct-fill paths — they differ
 *  only in `changeSource` and whose user id gets attributed. */
async function upsertMemory(
  q: Querier, orgId: string, fields: MemoryFields,
  changeSource: 'owner' | 'ai_proposed' | 'onboarding_url', actorUserId: string | null,
): Promise<CompanyMemoryRow> {
  const current = await getCompanyMemory(q, orgId);
  const merged: MemoryFields = { ...(current ?? {}) };
  for (const key of MEMORY_FIELDS) {
    if (key in fields) merged[key] = fields[key] ?? null;
  }

  const nextVersion = (current?.version ?? 0) + 1;
  const columns = MEMORY_FIELDS;
  const values = columns.map((k) => merged[k] ?? null);

  const row = await q.one<CompanyMemoryRow>(
    `INSERT INTO company_memory (org_id, ${columns.join(', ')}, version, updated_by, updated_at)
     VALUES ($1, ${columns.map((_, i) => `$${i + 2}`).join(', ')}, $${columns.length + 2}, $${columns.length + 3}, now())
     ON CONFLICT (org_id) DO UPDATE SET
       ${columns.map((c) => `${c} = EXCLUDED.${c}`).join(', ')},
       version = EXCLUDED.version, updated_by = EXCLUDED.updated_by, updated_at = now()
     RETURNING *`,
    [orgId, ...values, nextVersion, actorUserId],
  );

  const snapshot: Record<string, string | null> = {};
  for (const key of MEMORY_FIELDS) snapshot[key] = row![key] ?? null;
  await q.exec(
    `INSERT INTO company_memory_versions (org_id, version, snapshot, change_source, changed_by)
     VALUES ($1, $2, $3::jsonb, $4, $5)`,
    [orgId, nextVersion, JSON.stringify(snapshot), changeSource, actorUserId],
  );

  return row!;
}

export function saveOwnerEdit(q: Querier, orgId: string, userId: string, fields: MemoryFields) {
  return upsertMemory(q, orgId, fields, 'owner', userId);
}

/** The one approval-gate exception: a brand-new org's first "paste a
 *  URL" fill writes straight to company_memory — there's nothing to
 *  protect on a blank slate. Refuses if the org already has a memory
 *  row, so this can never be used to silently overwrite an existing,
 *  owner-curated profile — that path is saveOwnerEdit or an approved
 *  proposal, always. */
export async function directFillFromOnboarding(
  q: Querier, orgId: string, fields: MemoryFields, actorUserId: string | null,
): Promise<CompanyMemoryRow> {
  const existing = await getCompanyMemory(q, orgId);
  if (existing) throw new Error('company_memory already exists for this org — use saveOwnerEdit or a proposal instead');
  return upsertMemory(q, orgId, fields, 'onboarding_url', actorUserId);
}

export interface ProposalRow {
  id: string; org_id: string; proposed_fields: MemoryFields; source_feature: string;
  reasoning: string; status: 'pending' | 'approved' | 'rejected';
  created_at: string; resolved_at: string | null; resolved_by: string | null;
}

export async function createProposal(
  q: Querier, orgId: string, proposedFields: MemoryFields, sourceFeature: string, reasoning: string,
): Promise<string> {
  const row = await q.one<{ id: string }>(
    `INSERT INTO company_memory_proposals (org_id, proposed_fields, source_feature, reasoning)
     VALUES ($1, $2::jsonb, $3, $4) RETURNING id`,
    [orgId, JSON.stringify(proposedFields), sourceFeature, reasoning],
  );
  return row!.id;
}

export function listPendingProposals(q: Querier, orgId: string): Promise<ProposalRow[]> {
  return q.rows<ProposalRow>(
    `SELECT id, org_id, proposed_fields, source_feature, reasoning, status, created_at, resolved_at, resolved_by
       FROM company_memory_proposals WHERE org_id = $1 AND status = 'pending' ORDER BY created_at`,
    [orgId],
  );
}

/** Returns null if the proposal doesn't exist or isn't pending (already
 *  resolved) — caller maps that to 404/409 as fits its own route. */
export async function resolveProposal(
  q: Querier, orgId: string, proposalId: string, userId: string, decision: 'approved' | 'rejected',
): Promise<CompanyMemoryRow | null> {
  const proposal = await q.one<ProposalRow>(
    `SELECT * FROM company_memory_proposals WHERE id = $1 AND org_id = $2 AND status = 'pending'`,
    [proposalId, orgId],
  );
  if (!proposal) return null;

  await q.exec(
    `UPDATE company_memory_proposals SET status = $2, resolved_at = now(), resolved_by = $3 WHERE id = $1`,
    [proposalId, decision, userId],
  );

  if (decision === 'rejected') return getCompanyMemory(q, orgId);
  return upsertMemory(q, orgId, proposal.proposed_fields, 'ai_proposed', userId);
}

export interface VersionRow {
  id: number; org_id: string; version: number; snapshot: MemoryFields;
  change_source: string; changed_by: string | null; created_at: string;
}

export function listVersions(q: Querier, orgId: string): Promise<VersionRow[]> {
  return q.rows<VersionRow>(
    `SELECT * FROM company_memory_versions WHERE org_id = $1 ORDER BY version DESC`,
    [orgId],
  );
}

/** Service area, read live from organizations/locations — never stored
 *  in company_memory itself. */
export async function getServiceAreaSummary(q: Querier, orgId: string): Promise<string | null> {
  const org = await q.one<{
    service_area_mode: string; service_radius_miles: string | null;
    city: string | null; region: string | null;
  }>(`SELECT service_area_mode, service_radius_miles, city, region FROM organizations WHERE id = $1`, [orgId]);
  if (!org) return null;

  if (org.service_area_mode === 'radius' && org.service_radius_miles) {
    const base = [org.city, org.region].filter(Boolean).join(', ');
    // numeric(6,2) comes back as "25.00" — Number() strips the trailing
    // zeros so this reads "25-mile radius", not "25.00-mile radius".
    const miles = Number(org.service_radius_miles);
    return `${miles}-mile radius${base ? ` from ${base}` : ''}`;
  }

  const cities = await q.rows<{ name: string; region: string | null }>(
    `SELECT name, region FROM locations WHERE org_id = $1 AND is_active = true ORDER BY priority, name`,
    [orgId],
  );
  if (cities.length === 0) return null;
  return cities.map((c) => (c.region ? `${c.name}, ${c.region}` : c.name)).join('; ');
}

/** Tracked competitors, read live from seo_competitors — never stored
 *  in company_memory itself. */
export async function getCompetitorsSummary(q: Querier, orgId: string): Promise<string | null> {
  const rows = await q.rows<{ name: string; domain: string }>(
    `SELECT name, domain FROM seo_competitors WHERE org_id = $1 AND is_tracked = true ORDER BY created_at`,
    [orgId],
  );
  if (rows.length === 0) return null;
  return rows.map((r) => `${r.name} (${r.domain})`).join(', ');
}

/** The one function every AI route actually calls (via
 *  resolveAIContext). Renders the full context — stored memory fields
 *  plus the live service-area/competitors reads — as one text block
 *  ready to splice into a system prompt. Returns null if there's
 *  nothing at all (a brand-new org with no memory and no service area/
 *  competitors yet) so callers can skip adding an empty section. */
export async function renderCompanyMemoryBlock(q: Querier, orgId: string): Promise<string | null> {
  const [memory, serviceArea, competitors] = [
    await getCompanyMemory(q, orgId),
    await getServiceAreaSummary(q, orgId),
    await getCompetitorsSummary(q, orgId),
  ];

  const lines: string[] = [];
  if (serviceArea) lines.push(`Service area: ${serviceArea}`);
  if (competitors) lines.push(`Known competitors: ${competitors}`);
  if (memory) {
    for (const key of MEMORY_FIELDS) {
      const value = memory[key];
      if (value && value.trim()) lines.push(`${FIELD_LABELS[key]}: ${value.trim()}`);
    }
  }

  if (lines.length === 0) return null;
  return `What we know about this business (from Company Memory — use it, don't contradict it):\n${lines.join('\n')}`;
}

/** Every AI route's one-line call site: splices the rendered memory
 *  block onto an existing system prompt, or returns it unchanged if
 *  there's nothing recorded yet. */
export function appendCompanyMemory(systemPrompt: string, memoryBlock: string | null): string {
  return memoryBlock ? `${systemPrompt}\n\n${memoryBlock}` : systemPrompt;
}
