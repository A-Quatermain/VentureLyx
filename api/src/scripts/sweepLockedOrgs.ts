/**
 * Venturelyx :: locked-org retention sweep.
 *
 *   node dist/scripts/sweepLockedOrgs.js            # dry run — logs candidates, deletes nothing
 *   node dist/scripts/sweepLockedOrgs.js --live      # the real thing
 *
 * docs/specs/trial-plan.md: an org locked by a failed trial conversion
 * (organizations.status='paused', locked_at set — see
 * routes/billing.ts's syncSubscriptionFromStripe) keeps its data for 30
 * days, not deleted immediately, so a corrected card can still recover
 * the account within that window. This is the thing that actually runs
 * the delete once that window has passed — lib/orgDelete.ts's
 * deleteOrganization() already does the real teardown; this just calls
 * it on a timer for orgs that are still locked 30+ days later.
 *
 * Defaults to dry-run on purpose — the crontab entry below intentionally
 * omits --live for now (nightly, logging candidates, deleting nothing)
 * until someone decides real deletion should actually start running
 * unattended. Flip that by adding --live to the crontab line, not by
 * changing this file.
 *
 * Deliberately re-checks status = 'paused' right before deleting (not
 * just "locked_at is old") — an org that recovered (card fixed, webhook
 * flipped status back and cleared locked_at) must never be swept just
 * because its now-stale locked_at briefly lingered past 30 days in some
 * edge-case ordering; the WHERE clause's own freshness check makes that
 * impossible, but the extra guard costs nothing and says so explicitly.
 *
 * Reports every run to cron_health (046_cron_health.sql,
 * 052_cron_health_detail.sql) as job_name='sweep_locked_orgs' — same
 * convention the Python host crons use (scripts/cron_common.py's
 * record_attempt), surfaced on the admin Cron health card.
 *
 * Wired to crontab:
 * `0 4 * * * cd /opt/venturelyx && docker compose -f infra/docker-compose.data.yml
 * -f infra/docker-compose.workers.yml --env-file infra/.env run --rm grow-worker
 * node dist/scripts/sweepLockedOrgs.js >> /opt/venturelyx/logs/vx-locked-org-sweep.log 2>&1`
 * — reuses the grow-worker image (same `venturelyx/api:latest` build as
 * this script, already wired to the app DB role) rather than spinning up
 * a one-off from docker-compose.app.yml's api service.
 */
import { withPlatform, shutdown, type Querier } from '../lib/db.js';
import { deleteOrganization } from '../lib/orgDelete.js';

const RETENTION_DAYS = 30;
const JOB_NAME = 'sweep_locked_orgs';
const live = process.argv.includes('--live');

async function recordCronHealth(success: boolean, detail: string, error: string | null) {
  await withPlatform((q) => q.exec(
    `INSERT INTO cron_health (job_name, last_attempt_at, last_success_at, last_error, last_detail, updated_at)
     VALUES ($1, now(), CASE WHEN $2 THEN now() ELSE NULL END, $3, $4, now())
     ON CONFLICT (job_name) DO UPDATE SET
       last_attempt_at = now(),
       last_success_at = CASE WHEN $2 THEN now() ELSE cron_health.last_success_at END,
       last_error = $3, last_detail = $4, updated_at = now()`,
    [JOB_NAME, success, error, detail],
  ));
}

async function main() {
  const candidates = await withPlatform((q) =>
    q.rows<{ id: string; name: string; slug: string; locked_at: string }>(
      `SELECT id, name, slug, locked_at FROM organizations
        WHERE status = 'paused' AND locked_at IS NOT NULL
          AND locked_at <= now() - ($1 || ' days')::interval
          AND deleted_at IS NULL`,
      [RETENTION_DAYS],
    ),
  );

  if (!live) {
    console.log(`DRY RUN: ${candidates.length} org(s) locked ${RETENTION_DAYS}+ days — would delete:`);
    for (const org of candidates) {
      console.log(`  WOULD DELETE ${org.name} (${org.id}) — locked since ${org.locked_at}`);
    }
    const detail = candidates.length === 0
      ? '0 candidates, dry-run'
      : `${candidates.length} candidate(s), dry-run — nothing deleted: ${candidates.map((o) => o.name).join(', ')}`;
    await recordCronHealth(true, detail, null);
    return;
  }

  console.log(`${candidates.length} org(s) locked ${RETENTION_DAYS}+ days, deleting:`);
  let deletedCount = 0;
  for (const org of candidates) {
    await withPlatform(async (q: Querier) => {
      const result = await deleteOrganization(q, org.id, org.slug, {
        actorUserId: null, actorType: 'system', actorLabel: 'sweepLockedOrgs.ts — 30-day trial-lock retention', ip: null,
      });
      if (result) { deletedCount++; console.log(`  deleted ${org.name} (${org.id}) — locked since ${org.locked_at}`); }
      else console.log(`  skipped ${org.name} (${org.id}) — already gone`);
    });
  }
  await recordCronHealth(true, `${deletedCount} of ${candidates.length} candidate(s) deleted`, null);
}

main()
  .catch(async (err) => {
    console.error(err);
    await recordCronHealth(false, live ? 'live run failed' : 'dry run failed', String(err?.message ?? err));
    process.exitCode = 1;
  })
  .finally(() => shutdown());
