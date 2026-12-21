/**
 * Venturelyx :: Build module nightly daily cycle.
 *
 *   node dist/scripts/buildDailyCycle.js
 *
 * For every org with modules.build = true, turns existing signals (leads
 * waiting for a reply, completed jobs never asked for a review, reviews
 * without a reply, stale open deals, open Growth Scan opportunities) into
 * proposed build_actions rows (lib/buildActions.ts's runDailyCycleForOrg),
 * then emails the org's owner(s) a digest if anything is waiting. Design
 * record: docs/specs/build-module.md.
 *
 * Wired to the host's own crontab (crontab -l, not sudo's — that's where
 * every other scheduled job here actually lives, docs/DEPLOY-*.md's `sudo
 * crontab` lines notwithstanding):
 *   0 6 * * * cd /opt/venturelyx && docker compose -f infra/docker-compose.data.yml
 *   -f infra/docker-compose.workers.yml --env-file infra/.env run --rm grow-worker
 *   node dist/scripts/buildDailyCycle.js >> /opt/venturelyx/logs/vx-build-cycle.log 2>&1
 * 06:00 UTC — well outside any US business-hours window, same posture as
 * every other nightly job already on this crontab. Runs via the
 * grow-worker service (same image as api, see docker-compose.workers.yml)
 * the same way sweepLockedOrgs.js/checkDiskUsage.js already do, rather
 * than spinning up a one-off container from the live api service's own
 * compose file.
 */
import { withTenant, withPlatform, shutdown } from '../lib/db.js';
import { runDailyCycleForOrg, sendMorningDigestIfNeeded } from '../lib/buildActions.js';

const APP_BASE_URL = process.env.APP_BASE_URL ?? 'https://app.venturelyx.com';

async function main() {
  const orgs = await withPlatform((q) =>
    q.rows<{ id: string; name: string }>(
      `SELECT id, name FROM organizations
        WHERE status = 'active' AND deleted_at IS NULL
          AND coalesce((modules->>'build')::boolean, false)`,
    ),
  );

  console.log(`Build daily cycle: ${orgs.length} org(s) with Build enabled.`);

  for (const org of orgs) {
    try {
      // isStaff MUST be false here: runDailyCycleForOrg's own queries carry
      // no explicit org_id filter of their own, relying entirely on RLS's
      // `org_id = app.current_org()` to scope them to this one org.
      // isStaff: true adds `OR app.is_staff()` to that policy, which
      // bypasses tenant scoping outright — every query would then return
      // rows from every org in the database, not just this one. (Caught
      // this the hard way: it did exactly that in prod before this fix —
      // see the Part C follow-up report.)
      const result = await withTenant({ orgId: org.id, userId: null, isStaff: false }, (q) =>
        runDailyCycleForOrg(q, org.id),
      );
      // Checks the org's *current* total of proposed actions, not just
      // this run's new ones — an org with nothing new tonight but older
      // proposals still sitting unapproved still gets reminded.
      const digestSent = await withTenant({ orgId: org.id, userId: null, isStaff: false }, (q) =>
        sendMorningDigestIfNeeded(q, org.id, APP_BASE_URL),
      );
      console.log(
        `  ${org.name}: proposed ${result.proposed}` +
        (result.skippedCapped.length ? `, skipped (cap exceeded): ${result.skippedCapped.join(', ')}` : '') +
        (digestSent ? ', digest sent' : ''),
      );
    } catch (err) {
      console.error(`  ${org.name}: FAILED`, err);
    }
  }
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => shutdown());
