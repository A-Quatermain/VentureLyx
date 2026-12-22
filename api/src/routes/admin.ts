/**
 * Venturelyx :: staff admin console API.
 *
 * Every route here is staff-only, and "staff-only" means invisible to
 * everyone else — a non-staff caller gets reply.callNotFound() (Fastify's
 * own 404, byte-identical to hitting a route that was never registered),
 * never 401/403. A 403 would confirm this surface exists to anyone probing
 * it; 404 doesn't. The frontend's admin/layout.tsx does the same thing
 * server-side with Next's notFound() — this is the API-side half of that,
 * necessary in its own right since these routes are reachable directly.
 *
 * requireStaffOrNotFound() checks req.session.is_platform_staff directly,
 * not req.ctx.isStaff — ctx.isStaff (lib/db.ts's TenantContext, set by
 * plugins/context.ts) is only true when a staff user has NO org selected;
 * it goes false the moment they switch into a client's org, which an admin
 * console must not be gated on.
 *
 * Every route — reads included, not just writes — logs to audit_log with
 * staff_mode true, per the brief: staff impersonating/inspecting client
 * accounts and platform data is exactly the kind of access that needs a
 * trail regardless of whether anything changed.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { statfsSync } from 'node:fs';
import { z } from 'zod';
import { withPlatform, type Querier } from '../lib/db.js';
import { requireStaffOrNotFound } from '../lib/staffGuard.js';
import { encryptSecret } from '../lib/auth.js';
import { invalidatePaymentGateCache, invalidateSignupsPauseCache, HttpError } from '../plugins/context.js';
import { invalidateSmtpCache, sendEmail } from '../lib/email.js';
import { deleteOrganization } from '../lib/orgDelete.js';
import { syncStripeCustomerName } from '../lib/stripe.js';

async function auditAdmin(
  q: Querier, req: FastifyRequest, action: string, diff?: unknown,
): Promise<void> {
  await q.exec(
    `INSERT INTO audit_log (org_id, actor_user, actor_type, action, staff_mode, ip, diff)
     VALUES (NULL, $1, 'user', $2, true, $3, $4)`,
    [req.session!.user_id, action, req.ip, diff ? JSON.stringify(diff) : null],
  );
}

// db/migrations/001_platform_core.sql's own comment on organizations.modules:
// '{"scaleseo": true, "operate": true, "ai_team": false}' — this list exists
// to render/validate the toggle UI against that same key convention, not to
// introduce a second one. Kept here rather than shared with
// web/src/lib/modules.ts because that file's keys are hyphenated route
// slugs ('ai-team'), a different, frontend-only concern.
// leadsource_nationwide_provider: not a module of its own — an add-on
// flag on top of the leadsource module (LeadSource nationwide-expansion
// task, item 3/4). Staff grants it per org once that org is paying for
// the (still-unpicked) nationwide paid provider; it only gates use of
// the platform-wide key (leadsource_platform_provider_keys,
// 067_leadsource_nationwide_provider.sql) — an org with its own BYO key
// doesn't need this flag at all. Outside BILLABLE_MODULES
// (lib/billingEntitlements.ts) like 'build'/'source' already are, so
// it's untouched by Stripe/the billing webhook, same as those.
const MODULE_KEYS = ['build', 'source', 'operate', 'scaleseo', 'grow', 'ai_team', 'reviews', 'leadsource', 'leadsource_nationwide_provider'] as const;

const WAITLIST_STATUSES = ['new', 'contacted', 'converted'] as const;

function csvEscape(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export default async function adminRoutes(app: FastifyInstance) {
  // ---- Dashboard ------------------------------------------------------------
  app.get('/admin/summary', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;

    return withPlatform(async (q) => {
      await auditAdmin(q, req, 'admin.summary.view');
      const [users, orgs, waitlistNew] = await Promise.all([
        q.one<{ n: string | number }>(`SELECT COUNT(*) AS n FROM users WHERE deleted_at IS NULL`),
        // Excludes prospects — a Growth Scan lead is not a customer, and
        // counting it here would inflate this number the moment a scan
        // comes in. routes/growthScans.ts's GET /admin/growth-scans is the
        // dedicated leads count.
        q.one<{ n: string | number }>(`SELECT COUNT(*) AS n FROM organizations WHERE deleted_at IS NULL AND status != 'prospect'`),
        q.one<{ n: string | number }>(`SELECT COUNT(*) AS n FROM waitlist WHERE status = 'new'`),
      ]);
      return {
        userCount: Number(users?.n ?? 0),
        orgCount: Number(orgs?.n ?? 0),
        waitlistNewCount: Number(waitlistNew?.n ?? 0),
      };
    });
  });

  // A failed cron run (scripts/leadsource_due.py etc.) used to surface
  // only in that job's own per-run log file — nobody was watching it,
  // confirmed live (046_cron_health.sql's own header has the story).
  // Every run upserts its own row there now; this is what actually makes
  // that visible rather than requiring someone to go find the right log.
  // Each job's own cadence matters here — a quarterly job going quiet
  // for 80 days is normal, a daily one going quiet for more than a day
  // is not.
  const CRON_EXPECTED_CADENCE_HOURS: Record<string, number> = {
    leadsource_due: 26, // fires daily; +2h buffer past the usual 24
    leadsource_quarterly_due: 2200, // fires ~every 90 days; +~3 day buffer
    sweep_locked_orgs: 26, // fires daily; +2h buffer past the usual 24
    disk_check: 26, // fires daily; +2h buffer past the usual 24
    purge_deleted_orgs: 26, // fires daily; +2h buffer past the usual 24
    postgres_backup: 26, // fires daily; +2h buffer past the usual 24
    backup_restore_test: 170, // fires weekly; +2h buffer past the usual 168
  };

  app.get('/admin/cron-health', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;

    return withPlatform(async (q) => {
      await auditAdmin(q, req, 'admin.cron_health.view');
      const rows = await q.rows<{
        job_name: string; last_attempt_at: string | null; last_success_at: string | null;
        last_error: string | null; last_detail: string | null;
      }>(`SELECT job_name, last_attempt_at, last_success_at, last_error, last_detail FROM cron_health ORDER BY job_name`);

      const seen = new Set(rows.map((r) => r.job_name));
      const missing = Object.keys(CRON_EXPECTED_CADENCE_HOURS)
        .filter((name) => !seen.has(name))
        .map((job_name) => ({ job_name, last_attempt_at: null, last_success_at: null, last_error: null, last_detail: null }));

      const jobs = [...rows, ...missing].map((r) => {
        const cadenceHours = CRON_EXPECTED_CADENCE_HOURS[r.job_name] ?? 26;
        const ageHours = r.last_attempt_at ? (Date.now() - new Date(r.last_attempt_at).getTime()) / 3_600_000 : Infinity;
        return { ...r, is_stale: ageHours > cadenceHours };
      });

      // statfsSync('/') inside this container reports the same underlying
      // host disk (overlay2's storage lives on the host's own root
      // filesystem, not a separately-sized volume) — confirmed directly
      // against `df /` on acxnet07. No df binary dependency, no shell-out.
      const disk = statfsSync('/');
      const diskUsedBlocks = disk.blocks - disk.bfree;
      const diskUsagePercent = Math.round((diskUsedBlocks / (diskUsedBlocks + disk.bavail)) * 1000) / 10;

      return { jobs, diskUsagePercent };
    });
  });

  // ---- Uptime (api/src/scripts/uptimeCheck.ts, every 5 minutes) ---------
  // Current status per target plus recent history, for the admin health
  // page. "Current" is each target's own latest row, not a shared
  // timestamp — the checks run in sequence, a few seconds apart.
  app.get('/admin/uptime', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;

    return withPlatform(async (q) => {
      await auditAdmin(q, req, 'admin.uptime.view');
      const rows = await q.rows<{
        target: string; checked_at: string; up: boolean; status_code: number | null;
        response_ms: number | null; error: string | null;
      }>(
        `SELECT target, checked_at, up, status_code, response_ms, error
           FROM uptime_checks
          WHERE checked_at > now() - interval '24 hours'
          ORDER BY target, checked_at DESC`,
      );
      const byTarget = new Map<string, typeof rows>();
      for (const r of rows) {
        if (!byTarget.has(r.target)) byTarget.set(r.target, []);
        byTarget.get(r.target)!.push(r);
      }
      const targets = [...byTarget.entries()].map(([target, history]) => ({
        target,
        current: history[0] ?? null,
        history: history.slice(0, 50),
      }));
      return { targets };
    });
  });

  // ---- Users ------------------------------------------------------------
  app.get('/admin/users', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;

    return withPlatform(async (q) => {
      await auditAdmin(q, req, 'admin.users.list');
      return q.rows(
        `SELECT id, email, full_name, is_platform_staff,
                (totp_enabled_at IS NOT NULL) AS mfa_enabled,
                last_login_at, created_at
           FROM users
          WHERE deleted_at IS NULL
          ORDER BY created_at DESC`,
      );
    });
  });

  // ---- Organizations ------------------------------------------------------
  const orgListQuery = z.object({ includeProspects: z.coerce.boolean().default(false) });

  app.get('/admin/organizations', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    // Excludes prospects by default — Growth Scan leads live in their own
    // console (GET /admin/growth-scans), not mixed into the customer list.
    // includeProspects=true is an explicit escape hatch for staff who want
    // the unfiltered view, never the default.
    const { includeProspects } = orgListQuery.parse(req.query);

    return withPlatform(async (q) => {
      await auditAdmin(q, req, 'admin.organizations.list');
      return q.rows(
        `SELECT o.id, o.name, o.slug, o.status, o.vertical, o.modules, o.created_at,
                owner.email AS owner_email,
                COALESCE(mem.n, 0)::int AS member_count,
                COALESCE(sites.n, 0)::int AS site_count
           FROM organizations o
      LEFT JOIN LATERAL (
                  SELECT u.email FROM memberships m
                    JOIN users u ON u.id = m.user_id
                   WHERE m.org_id = o.id AND m.role = 'owner'
                   ORDER BY m.created_at LIMIT 1
                ) owner ON true
      LEFT JOIN LATERAL (SELECT COUNT(*)::int AS n FROM memberships m WHERE m.org_id = o.id) mem ON true
      LEFT JOIN LATERAL (SELECT COUNT(*)::int AS n FROM seo_sites s WHERE s.org_id = o.id) sites ON true
          WHERE o.deleted_at IS NULL AND ($1 OR o.status != 'prospect')
          ORDER BY o.created_at DESC`,
        [includeProspects],
      );
    });
  });

  app.get('/admin/organizations/:id', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);

    return withPlatform(async (q) => {
      const org = await q.one(
        `SELECT id, name, legal_name, previous_name, slug, status, vertical, website_url, modules, created_at
           FROM organizations WHERE id = $1 AND deleted_at IS NULL`,
        [id],
      );
      if (!org) return reply.callNotFound();

      await auditAdmin(q, req, 'admin.organization.view', { org_id: id });

      const [members, sites] = await Promise.all([
        q.rows(
          `SELECT u.id, u.email, u.full_name, m.role, m.created_at AS member_since
             FROM memberships m JOIN users u ON u.id = m.user_id
            WHERE m.org_id = $1 ORDER BY m.created_at`,
          [id],
        ),
        q.rows(
          `SELECT id, in_health_score, is_primary FROM seo_sites WHERE org_id = $1`,
          [id],
        ),
      ]);

      return { ...org, members, sites };
    });
  });

  const modulesUpdateInput = z.object({
    modules: z.record(z.enum(MODULE_KEYS), z.boolean()),
  });

  // Manual entitlement toggle for founding clients ahead of Stripe, or any
  // other admin grant outside the Stripe webhook's own writes — this is
  // one of the two ways (the other being syncEntitlements on a webhook
  // event) organizations.modules gets written, and lib/moduleAccess.ts's
  // moduleGate enforces it on every billable-module route, reads
  // included. Merges into the existing jsonb rather than replacing it, so
  // a partial {grow: false} body only touches that key.
  app.patch('/admin/organizations/:id/modules', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = modulesUpdateInput.parse(req.body);

    return withPlatform(async (q) => {
      const before = await q.one<{ modules: Record<string, boolean> }>(
        `SELECT modules FROM organizations WHERE id = $1 AND deleted_at IS NULL`,
        [id],
      );
      if (!before) return reply.callNotFound();

      const merged = { ...before.modules, ...body.modules };
      const updated = await q.one(
        `UPDATE organizations SET modules = $2, updated_at = now()
          WHERE id = $1 RETURNING id, modules`,
        [id, JSON.stringify(merged)],
      );

      await auditAdmin(q, req, 'admin.organization.modules_update', {
        org_id: id, before: before.modules, after: merged,
      });

      return updated;
    });
  });

  // ---- Rename an organization -------------------------------------------
  // Org id and slug never change — this only touches name/legal_name.
  // previous_name is set to the old name so the detail page can show
  // "(formerly ...)"; the full history stays in audit_log regardless.
  const renameInput = z.object({
    name: z.string().trim().min(1).max(200),
    legal_name: z.string().trim().max(300).nullable().optional(),
  });
  app.patch('/admin/organizations/:id/name', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = renameInput.parse(req.body);

    return withPlatform(async (q) => {
      const before = await q.one<{ name: string; legal_name: string | null }>(
        `SELECT name, legal_name FROM organizations WHERE id = $1 AND deleted_at IS NULL`,
        [id],
      );
      if (!before) return reply.callNotFound();

      const renamed = before.name !== body.name;
      const updated = await q.one(
        `UPDATE organizations
            SET name = $2, legal_name = $3, updated_at = now(),
                previous_name = CASE WHEN $4::boolean THEN organizations.name ELSE previous_name END
          WHERE id = $1
        RETURNING id, name, legal_name, previous_name`,
        [id, body.name, body.legal_name ?? null, renamed],
      );

      await auditAdmin(q, req, 'admin.organization.rename', {
        org_id: id, name_before: before.name, name_after: body.name,
        legal_name_before: before.legal_name, legal_name_after: body.legal_name ?? null,
      });

      // Hard rule: name/description only, never price/plan/subscription.
      // Never blocks the rename — a Stripe failure is reported, not thrown.
      let stripeSynced: boolean | null = null;
      if (renamed) {
        const result = await syncStripeCustomerName(q, id, body.name);
        stripeSynced = result.synced;
      }

      return { ...updated, stripe_synced: stripeSynced };
    });
  });

  // Bulk grant — LeadSource (and any future default-disabled module)
  // needs a fast "turn it on for everyone already live" action, not just
  // one-org-at-a-time. Same merge-not-replace semantics as the single-org
  // route above, same audit trail, one row per org actually changed (an
  // org that already had it on is skipped, not re-logged as a change).
  app.post('/admin/organizations/grant-module', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    const { module: moduleKey } = z.object({ module: z.enum(MODULE_KEYS) }).parse(req.body);

    return withPlatform(async (q) => {
      const orgs = await q.rows<{ id: string; name: string; modules: Record<string, boolean> }>(
        `SELECT id, name, modules FROM organizations WHERE status = 'active' AND deleted_at IS NULL`,
      );
      const changed: string[] = [];
      for (const org of orgs) {
        if (org.modules?.[moduleKey] === true) continue; // already on — not a change
        const merged = { ...org.modules, [moduleKey]: true };
        await q.exec(`UPDATE organizations SET modules = $2, updated_at = now() WHERE id = $1`, [org.id, JSON.stringify(merged)]);
        changed.push(org.id);
      }
      await auditAdmin(q, req, 'admin.organization.modules_grant_all', {
        module: moduleKey, org_count: orgs.length, changed_count: changed.length, changed_org_ids: changed,
      });
      return { ok: true, org_count: orgs.length, changed_count: changed.length };
    });
  });

  // ---- Delete an organization ------------------------------------------------
  // Hard delete — relies on every organizations.* FK being ON DELETE
  // CASCADE (verified against information_schema: every org_id FK across
  // the schema is CASCADE except audit_log/email_log, which are SET NULL
  // so history survives with org_id nulled rather than being removed).
  // Guardrails, per the brief this shipped with:
  //   - caller must echo the org's own slug back, so a staff member can't
  //     fat-finger a different org's id into the request
  //   - refused outright if the org has any active/trialing Stripe
  //     subscription — cancel it first, this route never touches Stripe
  //   - the audit entry is written with org_id NULL (auditAdmin's own
  //     convention) specifically so it is NOT itself cascade-deleted a
  //     moment later; the org's id/name/slug and every nonzero row count
  //     removed live in the diff instead
  //   - never touches the users table — a deleted org's members keep
  //     their account, just with one fewer membership; the caller is
  //     told which user ids are now org-less so staff can follow up
  //   - never touches Stripe — a billing_customers row for this org (if
  //     any) is reported back, not deleted; that's a separate, explicit
  //     action against a live Stripe account
  app.post('/admin/organizations/:id/delete', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { confirmSlug } = z.object({ confirmSlug: z.string().trim().min(1) }).parse(req.body);

    return withPlatform(async (q) => {
      const result = await deleteOrganization(q, id, confirmSlug, {
        actorUserId: req.session!.user_id, actorType: 'user', actorLabel: null, ip: req.ip,
      });
      if (!result) return reply.callNotFound();

      return {
        ok: true,
        deleted_org_id: result.deletedOrgId,
        row_counts: result.rowCounts,
        orphaned_user_ids: result.orphanedUserIds,
        stripe_customer_id: result.stripeCustomerId,
      };
    });
  });

  // ---- Pending org deletions (owner-initiated soft delete, 30-day grace) ----
  // Separate from the hard-delete route just above — these orgs are
  // mid-grace-period (organizations.deleted_at set, not yet purged).
  // api/src/scripts/purgeDeletedOrgs.ts hard-purges them past purge_at via
  // the same deleteOrganization() the route above uses; staff can also
  // force a restore here before that happens, e.g. a locked-out owner who
  // lost the emailed restore link.
  app.get('/admin/organizations/pending-deletions', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    return withPlatform((q) =>
      q.rows(
        `SELECT id, name, slug, deleted_at, purge_at, delete_requested_by
           FROM organizations WHERE deleted_at IS NOT NULL ORDER BY purge_at`,
      ),
    );
  });

  app.post('/admin/organizations/:id/restore', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);

    return withPlatform(async (q) => {
      const org = await q.one<{ id: string; name: string }>(
        `UPDATE organizations SET deleted_at = NULL, purge_at = NULL, delete_requested_by = NULL
          WHERE id = $1 AND deleted_at IS NOT NULL RETURNING id, name`,
        [id],
      );
      if (!org) return reply.callNotFound();
      await auditAdmin(q, req, 'admin.organization.force_restore', { org_id: org.id, org_name: org.name });
      return { ok: true, org_id: org.id, org_name: org.name };
    });
  });

  // ---- Email log ------------------------------------------------------------
  const emailLogQuery = z.object({ status: z.enum(['sent', 'failed']).optional() });

  app.get('/admin/email-log', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    const { status } = emailLogQuery.parse(req.query);

    return withPlatform((q) =>
      q.rows(
        `SELECT id, to_address, template, status, error, org_id, created_at
           FROM email_log
          WHERE ($1::text IS NULL OR status = $1)
          ORDER BY created_at DESC
          LIMIT 200`,
        [status ?? null],
      ),
    );
  });

  // ---- Waitlist -----------------------------------------------------------
  const waitlistQuery = z.object({ status: z.enum(WAITLIST_STATUSES).optional() });

  app.get('/admin/waitlist', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    const { status } = waitlistQuery.parse(req.query);

    return withPlatform(async (q) => {
      await auditAdmin(q, req, 'admin.waitlist.list', { status: status ?? null });
      return q.rows(
        `SELECT id, email, business_name, website_url, phone, interest,
                source_page, status, notes, created_at, updated_at
           FROM waitlist
          WHERE ($1::text IS NULL OR status = $1)
          ORDER BY created_at DESC`,
        [status ?? null],
      );
    });
  });

  app.get('/admin/waitlist/export.csv', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;

    const rows = await withPlatform(async (q) => {
      await auditAdmin(q, req, 'admin.waitlist.export');
      return q.rows<Record<string, unknown>>(
        `SELECT email, business_name, website_url, phone, interest,
                source_page, status, notes, created_at
           FROM waitlist ORDER BY created_at DESC`,
      );
    });

    const header = ['email', 'business_name', 'website_url', 'phone', 'interest', 'source_page', 'status', 'notes', 'created_at'];
    const lines = [header.join(',')];
    for (const r of rows) lines.push(header.map((h) => csvEscape(r[h])).join(','));

    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="waitlist-${new Date().toISOString().slice(0, 10)}.csv"`);
    return lines.join('\n');
  });

  const waitlistUpdateInput = z.object({
    status: z.enum(WAITLIST_STATUSES).optional(),
    notes: z.string().max(5000).optional(),
  });

  app.patch('/admin/waitlist/:id', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = waitlistUpdateInput.parse(req.body);

    return withPlatform(async (q) => {
      const existing = await q.one(`SELECT id FROM waitlist WHERE id = $1`, [id]);
      if (!existing) return reply.callNotFound();

      const updated = await q.one(
        `UPDATE waitlist SET
           status = COALESCE($2, status),
           notes  = COALESCE($3, notes),
           updated_at = now()
         WHERE id = $1
         RETURNING id, email, status, notes, updated_at`,
        [id, body.status ?? null, body.notes ?? null],
      );

      await auditAdmin(q, req, 'admin.waitlist.update', { waitlist_id: id, ...body });

      return updated;
    });
  });

  // ---- Platform settings ---------------------------------------------------
  // Operational toggles only — dollar amounts still come from Stripe via
  // lookup_key, never duplicated here (platform_settings table's own
  // header). payment_gate_enabled: db/migrations/025's kill switch.

  app.get('/admin/settings/payment-gate', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    return withPlatform(async (q) => {
      const row = await q.one<{ value: boolean }>(
        `SELECT value FROM platform_settings WHERE key = 'payment_gate_enabled'`,
      );
      return { enabled: row?.value ?? false };
    });
  });

  app.patch('/admin/settings/payment-gate', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);

    await withPlatform(async (q) => {
      await q.exec(
        `INSERT INTO platform_settings (key, value, updated_by, updated_at)
         VALUES ('payment_gate_enabled', $1::jsonb, $2, now())
         ON CONFLICT (key) DO UPDATE SET value = $1::jsonb, updated_by = $2, updated_at = now()`,
        [JSON.stringify(enabled), req.session!.user_id],
      );
      await auditAdmin(q, req, 'admin.settings.payment_gate.update', { enabled });
    });
    invalidatePaymentGateCache();
    return { ok: true, enabled };
  });

  // signups_paused: db/migrations/047's emergency stop on new account/org
  // creation (POST /auth/register, POST /orgs) — distinct from the payment
  // gate above, which is about locking *existing* unpaid orgs out of
  // modules. This one stops new ones from being created at all.
  app.get('/admin/settings/signups-pause', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    return withPlatform(async (q) => {
      const row = await q.one<{ value: boolean }>(
        `SELECT value FROM platform_settings WHERE key = 'signups_paused'`,
      );
      return { paused: row?.value ?? false };
    });
  });

  app.patch('/admin/settings/signups-pause', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    const { paused } = z.object({ paused: z.boolean() }).parse(req.body);

    await withPlatform(async (q) => {
      await q.exec(
        `INSERT INTO platform_settings (key, value, updated_by, updated_at)
         VALUES ('signups_paused', $1::jsonb, $2, now())
         ON CONFLICT (key) DO UPDATE SET value = $1::jsonb, updated_by = $2, updated_at = now()`,
        [JSON.stringify(paused), req.session!.user_id],
      );
      await auditAdmin(q, req, 'admin.settings.signups_pause.update', { paused });
    });
    invalidateSignupsPauseCache();
    return { ok: true, paused };
  });

  // SMTP. The password is write-only through this API — GET never returns
  // it, only passwordConfigured, same rule as the BYO AI provider keys
  // (routes/settings.ts's own comment explains why).
  app.get('/admin/settings/smtp', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    return withPlatform(async (q) => {
      const row = await q.one<{
        host: string | null; port: number; username: string | null;
        from_address: string | null; from_name: string | null;
        has_password: boolean;
      }>(
        `SELECT host, port, username, from_address, from_name,
                (credential_enc IS NOT NULL) AS has_password
           FROM platform_smtp_config WHERE id = 1`,
      );
      return {
        host: row?.host ?? null,
        port: row?.port ?? 465,
        username: row?.username ?? null,
        fromAddress: row?.from_address ?? null,
        fromName: row?.from_name ?? null,
        passwordConfigured: row?.has_password ?? false,
      };
    });
  });

  const smtpInput = z.object({
    host: z.string().trim().min(1).max(255),
    port: z.number().int().min(1).max(65535).default(465),
    username: z.string().trim().max(255).nullable().optional(),
    password: z.string().trim().min(1).max(500).optional(), // omit to leave the existing password untouched
    fromAddress: z.string().trim().email(),
    fromName: z.string().trim().min(1).max(200),
  });

  app.put('/admin/settings/smtp', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    const body = smtpInput.parse(req.body);

    await withPlatform(async (q) => {
      if (body.password) {
        const { enc, iv, tag } = encryptSecret(body.password);
        await q.exec(
          `INSERT INTO platform_smtp_config
             (id, host, port, username, from_address, from_name, credential_enc, credential_iv, credential_tag, updated_by, updated_at)
           VALUES (1,$1,$2,$3,$4,$5,$6,$7,$8,$9, now())
           ON CONFLICT (id) DO UPDATE SET
             host = $1, port = $2, username = $3, from_address = $4, from_name = $5,
             credential_enc = $6, credential_iv = $7, credential_tag = $8,
             updated_by = $9, updated_at = now()`,
          [body.host, body.port, body.username ?? null, body.fromAddress, body.fromName, enc, iv, tag, req.session!.user_id],
        );
      } else {
        // No password in this request — leave whatever's already encrypted
        // alone, only touch the non-secret fields. Fails loudly (not a
        // silent no-op) if nothing has ever been saved, since there's no
        // existing password to keep.
        const updated = await q.exec(
          `UPDATE platform_smtp_config SET
             host = $1, port = $2, username = $3, from_address = $4, from_name = $5,
             updated_by = $6, updated_at = now()
           WHERE id = 1`,
          [body.host, body.port, body.username ?? null, body.fromAddress, body.fromName, req.session!.user_id],
        );
        if (updated === 0) {
          throw new HttpError(400, 'Set a password the first time you configure SMTP.', 'password_required');
        }
      }
      await auditAdmin(q, req, 'admin.settings.smtp.update', { host: body.host, port: body.port, passwordChanged: !!body.password });
    });
    invalidateSmtpCache();
    return { ok: true };
  });

  // Sends through whatever's currently saved/resolved (lib/email.ts) —
  // never takes a password or any other credential in the request body.
  // Repeatable verification after any SMTP change, not a one-off.
  app.post('/admin/settings/smtp/test', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    const { to } = z.object({ to: z.string().trim().toLowerCase().email() }).parse(req.body);

    const result = await withPlatform(async (q) => {
      const sent = await sendEmail(q, {
        to,
        subject: 'Venturelyx SMTP test',
        html: '<p>This is a test email from Venturelyx admin settings. If you got this, SMTP is working.</p>',
        text: 'This is a test email from Venturelyx admin settings. If you got this, SMTP is working.',
        template: 'smtp_test',
      });
      await auditAdmin(q, req, 'admin.settings.smtp.test', { to, ok: sent.ok });
      return sent;
    });
    return result;
  });

  // LeadSource nationwide-expansion task, item 3/4: staff-managed
  // platform-wide key for the (still-unpicked) paid multi-state filing
  // feed — see 067_leadsource_nationwide_provider.sql. Not org data
  // (no org_id on the table), so withPlatform rather than req.db; per-org
  // access to it is the existing modules-toggle route above, under the
  // 'leadsource_nationwide_provider' key added to MODULE_KEYS.
  app.get('/admin/leadsource/nationwide-provider-key', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    return withPlatform((q) =>
      q.one(
        `SELECT provider, key_last4, status, last_tested_at, last_error, created_at
           FROM leadsource_platform_provider_keys WHERE revoked_at IS NULL`,
      ),
    );
  });

  app.put('/admin/leadsource/nationwide-provider-key', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    const { provider, key } = z.object({
      provider: z.string().trim().min(2).max(60),
      key: z.string().trim().min(8).max(300),
    }).parse(req.body);

    const { enc, iv, tag } = encryptSecret(key);
    const last4 = key.slice(-4);

    return withPlatform(async (q) => {
      await q.exec(
        `INSERT INTO leadsource_platform_provider_keys (provider, key_enc, key_iv, key_tag, key_last4, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (provider) WHERE revoked_at IS NULL DO UPDATE SET
           key_enc = $2, key_iv = $3, key_tag = $4, key_last4 = $5,
           status = 'untested', last_tested_at = NULL, last_error = NULL, created_by = $6, created_at = now()`,
        [provider, enc, iv, tag, last4, req.session!.user_id],
      );
      await auditAdmin(q, req, 'admin.leadsource.nationwide_key.save', { provider, key_last4: last4 });
      return { ok: true };
    });
  });

  app.delete('/admin/leadsource/nationwide-provider-key', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;
    return withPlatform(async (q) => {
      const row = await q.one<{ id: string }>(
        `UPDATE leadsource_platform_provider_keys SET revoked_at = now() WHERE revoked_at IS NULL RETURNING id`,
      );
      if (!row) throw new HttpError(404, 'No platform key saved yet', 'not_found');
      await auditAdmin(q, req, 'admin.leadsource.nationwide_key.remove', {});
      return { ok: true };
    });
  });
}
