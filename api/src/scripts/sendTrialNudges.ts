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
 * Add to the host's own crontab (see scripts/buildDailyCycle.ts's header
 * for why the host's own, not sudo's), once daily, well outside any
 * owner's working hours — this is a candidate line, not yet added:
 *   0 7 * * * cd /opt/venturelyx && docker compose -f infra/docker-compose.data.yml
 *   -f infra/docker-compose.workers.yml --env-file infra/.env run --rm grow-worker
 *   node dist/scripts/sendTrialNudges.js >> /opt/venturelyx/logs/vx-trial-nudges.log 2>&1
 */
import { withTenant, withPlatform, shutdown } from '../lib/db.js';
import { sendTrialNudgeIfDue, type TrialOrgRow } from '../lib/trialNudge.js';

async function main() {
  const orgs = await withPlatform((q) =>
    q.rows<TrialOrgRow>(
      `SELECT o.id, o.name, bs.created_at AS trial_started_at, o.settings
         FROM organizations o
         JOIN billing_subscriptions bs ON bs.org_id = o.id
        WHERE bs.status = 'trialing' AND o.status = 'active' AND o.deleted_at IS NULL`,
    ),
  );

  console.log(`Trial nudges: ${orgs.length} org(s) currently trialing.`);

  for (const org of orgs) {
    try {
      const day = await withTenant({ orgId: org.id, userId: null, isStaff: false }, (q) =>
        sendTrialNudgeIfDue(q, org),
      );
      if (day) console.log(`  ${org.name}: day ${day} nudge sent`);
    } catch (err) {
      console.error(`  ${org.name}: FAILED`, err);
    }
  }
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => shutdown());
