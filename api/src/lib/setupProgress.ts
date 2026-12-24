/**
 * Venturelyx :: getting-started checklist — shared step computation.
 *
 * Pulled out of routes/setup.ts so lib/trialNudge.ts can list an org's
 * still-unfinished steps in a trial nudge email without duplicating the
 * "what counts as done" logic in two places.
 */
import type { Querier } from './db.js';

export type SetupStepKey =
  | 'company_profile' | 'lead_capture' | 'google_review' | 'booking_page'
  | 'invite_teammate' | 'lead_alerts' | 'growth_scan';

export interface SetupStep {
  key: SetupStepKey;
  done: boolean;
}

export const SETUP_STEP_LABELS: Record<SetupStepKey, string> = {
  company_profile: 'Complete your company profile',
  lead_capture: 'Add a lead form or connect a website',
  google_review: 'Add a Google review link',
  booking_page: 'Set up your booking page',
  invite_teammate: 'Invite a teammate',
  lead_alerts: 'Turn on instant lead alerts',
  growth_scan: 'Run a Growth Scan on your own site',
};

export interface SetupProgress {
  steps: SetupStep[];
  done: number;
  total: number;
  dismissed: boolean;
}

/** q must already be tenant-scoped to orgId (withTenant/req.db) — every
 *  query below relies on app.current_org(), same convention as the rest
 *  of this file's caller (routes/setup.ts). */
export async function getSetupProgress(q: Querier): Promise<SetupProgress> {
  const row = await q.one<{
    settings: Record<string, unknown> | null;
    has_company_memory: boolean; lead_forms: number; sites: number;
    appointment_types: number; member_count: number;
    scanned_sites: number;
  }>(
    `SELECT o.settings,
            EXISTS (SELECT 1 FROM company_memory WHERE org_id = o.id) AS has_company_memory,
            (SELECT count(*) FROM lead_forms WHERE org_id = o.id)::int AS lead_forms,
            (SELECT count(*) FROM seo_sites WHERE org_id = o.id)::int AS sites,
            (SELECT count(*) FROM appointment_types WHERE org_id = o.id AND active)::int AS appointment_types,
            (SELECT count(*) FROM memberships WHERE org_id = o.id)::int AS member_count,
            (SELECT count(*) FROM seo_sites WHERE org_id = o.id AND enabled AND last_crawl_at IS NOT NULL)::int AS scanned_sites
       FROM organizations o WHERE o.id = app.current_org()`,
  );
  const s = row?.settings ?? {};

  const steps: SetupStep[] = [
    { key: 'company_profile', done: row?.has_company_memory ?? false },
    { key: 'lead_capture', done: (row?.lead_forms ?? 0) > 0 || (row?.sites ?? 0) > 0 },
    { key: 'google_review', done: !!(s.google_review_url as string | undefined) },
    { key: 'booking_page', done: (row?.appointment_types ?? 0) > 0 },
    { key: 'invite_teammate', done: (row?.member_count ?? 0) > 1 },
    { key: 'lead_alerts', done: (s.lead_alerts_enabled as boolean | undefined) !== false },
    { key: 'growth_scan', done: (row?.scanned_sites ?? 0) > 0 },
  ];
  const done = steps.filter((st) => st.done).length;

  return { steps, done, total: steps.length, dismissed: s.setup_dismissed === true };
}
