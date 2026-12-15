/**
 * Venturelyx :: flip platform_settings.signups_paused from the command line.
 *
 *   node dist/scripts/toggleSignupsPause.js --resume   # allow new signups
 *   node dist/scripts/toggleSignupsPause.js --pause    # emergency-stop them again
 *
 * Same UPSERT and audit_log write as PATCH /admin/settings/signups-pause
 * (routes/admin.ts) — just with no staff session to attribute it to, so
 * actor_user is NULL and actor_type is 'system' (db/migrations/001's own
 * audit_log convention), with a label identifying this script by name.
 *
 * No cache to invalidate here — plugins/context.ts's isSignupsPaused()
 * caches for 30s per-process inside vx-api itself; invalidateSignupsPauseCache()
 * only clears that same process's cache, which this script isn't. The
 * running vx-api picks up the new value on its own within 30s of this
 * write, with no restart needed.
 */
import { withPlatform, shutdown } from '../lib/db.js';

const pause = process.argv.includes('--pause');
const resume = process.argv.includes('--resume');

if (pause === resume) {
  console.error('Usage: toggleSignupsPause.js --pause | --resume');
  process.exit(1);
}

const paused = pause;

async function main() {
  await withPlatform(async (q) => {
    await q.exec(
      `INSERT INTO platform_settings (key, value, updated_by, updated_at)
       VALUES ('signups_paused', $1::jsonb, NULL, now())
       ON CONFLICT (key) DO UPDATE SET value = $1::jsonb, updated_by = NULL, updated_at = now()`,
      [JSON.stringify(paused)],
    );
    await q.exec(
      `INSERT INTO audit_log (org_id, actor_user, actor_type, action, staff_mode, ip, diff)
       VALUES (NULL, NULL, 'system', 'admin.settings.signups_pause.update', true, NULL, $1::jsonb)`,
      [JSON.stringify({ paused, via: 'toggleSignupsPause.ts' })],
    );
  });
  console.log(`signups_paused = ${paused}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => shutdown());
