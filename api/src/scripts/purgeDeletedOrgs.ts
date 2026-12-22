/**
 * Venturelyx :: daily sweep that permanently purges organizations past
 * their 30-day soft-delete grace period (routes/orgData.ts's owner-
 * facing "Delete organization", Part 1 of the 2026-12-22 data-export/
 * account-deletion brief). Same cron_health reporting convention as
 * checkDiskUsage.ts/sweepLockedOrgs.ts.
 *
 *   node dist/scripts/purgeDeletedOrgs.js
 *
 * The actual hard-delete is lib/orgDelete.ts's existing deleteOrganization()
 * — the staff admin tool's own code, reused rather than duplicated (that
 * file's own header now explains why it no longer filters deleted_at IS
 * NULL: this script is the reason). Its own active-subscription check
 * (status IN ('active','trialing')) stays in place as a real safety net —
 * by now the subscription should already show 'canceled' locally (the
 * owner route cancels it at request time, and the webhook syncs the
 * status), but if that sync hasn't landed for some reason, this script's
 * purge for that one org fails loudly (cron_health flags it) instead of
 * deleting data out from under a subscription Stripe still thinks is live.
 *
 * Wired to crontab, same pattern as checkDiskUsage.ts: `30 4 * * * cd
 * /opt/venturelyx && docker compose -f infra/docker-compose.data.yml -f
 * infra/docker-compose.workers.yml --env-file infra/.env run --rm
 * grow-worker node dist/scripts/purgeDeletedOrgs.js >>
 * /opt/venturelyx/logs/vx-purge-deleted-orgs.log 2>&1`
 */
import { withPlatform, shutdown } from '../lib/db.js';
import { deleteOrganization } from '../lib/orgDelete.js';

const JOB_NAME = 'purge_deleted_orgs';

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
  const due = await withPlatform((q) =>
    q.rows<{ id: string; slug: string; name: string }>(
      `SELECT id, slug, name FROM organizations WHERE deleted_at IS NOT NULL AND purge_at <= now()`,
    ),
  );
  console.log(`${due.length} organization(s) due for permanent purge`);

  const purged: string[] = [];
  const errors: string[] = [];
  for (const org of due) {
    try {
      await withPlatform((q) =>
        deleteOrganization(q, org.id, org.slug, {
          actorUserId: null, actorType: 'system', actorLabel: 'purgeDeletedOrgs.ts (30-day grace expired)', ip: null,
        }),
      );
      purged.push(org.name);
      console.log(`purged: ${org.name} (${org.id})`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${org.name}: ${msg}`);
      console.error(`failed to purge ${org.name} (${org.id}): ${msg}`);
    }
  }

  const detail = `${purged.length} purged, ${errors.length} failed, ${due.length} due`;
  if (errors.length > 0) {
    await recordCronHealth(false, detail, errors.join('; ').slice(0, 4000));
    process.exitCode = 1;
    return;
  }
  await recordCronHealth(true, detail, null);
}

main()
  .catch(async (err) => {
    console.error(err);
    await recordCronHealth(false, 'sweep failed to run', String(err?.message ?? err));
    process.exitCode = 1;
  })
  .finally(() => shutdown());
