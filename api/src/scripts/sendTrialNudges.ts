/**
 * Venturelyx :: trial day-1/3/6 getting-started nudge emails.
 *
 *   node dist/scripts/sendTrialNudges.js
 *
 * For every org whose Stripe subscription is still 'trialing', emails the
 * owner(s) once each at day 1, day 3, and day 6 of the trial if any
 * getting-started step is still unfinished (lib/trialNudge.ts). Never
 * touches Stripe or the trial itself — see that file's header for the
 * brief's own "don't change trial terms" rule this respects.
 *
 * On the host's own crontab, daily at 14:00 UTC (morning in New York);
 * see scripts/buildDailyCycle.ts's header for why the host's own, not sudo's.
 */
import { withTenant, withPlatform, shutdown } from '../lib/db.js';
import { listTrialingOrgs, sendTrialNudgeIfDue } from '../lib/trialNudge.js';

const JOB_NAME = 'trial_nudges';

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
  const orgs = await withPlatform(listTrialingOrgs);
  console.log(`Trial nudges: ${orgs.length} org(s) currently trialing.`);

  let handled = 0;
  const errors: string[] = [];
  for (const org of orgs) {
    try {
      const day = await withTenant({ orgId: org.id, userId: null, isStaff: false }, (q) =>
        sendTrialNudgeIfDue(q, org),
      );
      if (day) {
        handled++;
        console.log(`  ${org.name}: day ${day} nudge handled`);
      }
    } catch (err) {
      errors.push(`${org.name}: ${err instanceof Error ? err.message : String(err)}`);
      console.error(`  ${org.name}: FAILED`, err);
    }
  }

  const detail = `${orgs.length} trialing, ${handled} nudged, ${errors.length} failed`;
  await recordCronHealth(errors.length === 0, detail, errors.length ? errors.join('; ') : null);
  if (errors.length) process.exitCode = 1;
}

main()
  .catch(async (err) => {
    console.error(err);
    await recordCronHealth(false, 'run failed', String(err?.message ?? err)).catch(() => {});
    process.exitCode = 1;
  })
  .finally(() => shutdown());
