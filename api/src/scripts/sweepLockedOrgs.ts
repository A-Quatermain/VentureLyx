/**
 * Venturelyx :: locked-org retention sweep.
 *
 *   node dist/scripts/sweepLockedOrgs.js
 *
 * docs/specs/trial-plan.md: an org locked by a failed trial conversion
 * (organizations.status='paused', locked_at set — see
 * routes/billing.ts's syncSubscriptionFromStripe) keeps its data for 30
 * days, not deleted immediately, so a corrected card can still recover
 * the account within that window. This is the thing that actually runs
 * the delete once that window has passed — lib/orgDelete.ts's
 * deleteOrganization() already does the real teardown (built during the
 * credential-rotation work); this just calls it on a timer for orgs
 * that are still locked 30+ days later.
 *
 * Deliberately re-checks status = 'paused' right before deleting (not
 * just "locked_at is old") — an org that recovered (card fixed, webhook
 * flipped status back and cleared locked_at) must never be swept just
 * because its now-stale locked_at briefly lingered past 30 days in some
 * edge-case ordering; the WHERE clause's own freshness check makes that
 * impossible, but the extra guard costs nothing and says so explicitly.
 *
 * Not wired to a crontab by this change — same posture as
 * scripts/sweepStaleProspects.ts. Run it manually, or add
 * `0 4 * * * cd /opt/venturelyx && docker compose -f infra/docker-compose.app.yml
 * run --rm api node dist/scripts/sweepLockedOrgs.js >> /opt/venturelyx/logs/vx-locked-org-sweep.log 2>&1`
 * to crontab when ready for it to run nightly.
 */
import { withPlatform, shutdown, type Querier } from '../lib/db.js';
import { deleteOrganization } from '../lib/orgDelete.js';

const RETENTION_DAYS = 30;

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

  console.log(`${candidates.length} org(s) locked ${RETENTION_DAYS}+ days, deleting:`);
  for (const org of candidates) {
    await withPlatform(async (q: Querier) => {
      const result = await deleteOrganization(q, org.id, org.slug, {
        actorUserId: null, actorType: 'system', actorLabel: 'sweepLockedOrgs.ts — 30-day trial-lock retention', ip: null,
      });
      if (result) console.log(`  deleted ${org.name} (${org.id}) — locked since ${org.locked_at}`);
      else console.log(`  skipped ${org.name} (${org.id}) — already gone`);
    });
  }
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => shutdown());
