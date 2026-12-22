/**
 * Venturelyx :: daily disk-usage check for acxnet07, reported through the
 * same cron_health table the admin Cron health card already reads
 * (routes/admin.ts's GET /admin/cron-health, 046_cron_health.sql +
 * 052_cron_health_detail.sql) — same convention as sweepLockedOrgs.ts.
 *
 *   node dist/scripts/checkDiskUsage.js
 *
 * Distinct from GET /admin/cron-health's own live diskUsagePercent field
 * (computed fresh on every card load): that one answers "what's disk
 * usage right now"; this is a scheduled job with its own job_name row, so
 * if the cron itself stops firing, cron_health.is_stale flags THAT (a
 * silently-broken check is worse than a slow one), and a real breach gets
 * a real last_error instead of just a number someone has to remember to
 * look at. Warn at 80% (recorded as a passing run with a WARNING detail,
 * matching the card's own >80% styling), fail at 90% (recorded as a
 * failed run — last_error set, non-zero exit so the cron log shows it
 * too).
 *
 * statfsSync('/') inside this container reports the host's real usage —
 * overlay2's storage lives on acxnet07's own root filesystem, not a
 * separately-sized volume (verified directly against `df /` when the
 * live card field was added).
 *
 * Wired to crontab: `15 4 * * * cd /opt/venturelyx && docker compose -f
 * infra/docker-compose.data.yml -f infra/docker-compose.workers.yml
 * --env-file infra/.env run --rm grow-worker node dist/scripts/checkDiskUsage.js
 * >> /opt/venturelyx/logs/vx-disk-check.log 2>&1` — reuses the grow-worker
 * image (venturelyx/api:latest) like sweepLockedOrgs.ts, no new image.
 */
import { statfsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { withPlatform, shutdown } from '../lib/db.js';

const JOB_NAME = 'disk_check';
const WARN_PERCENT = 80;
const FAIL_PERCENT = 90;
// infra/docker-compose.workers.yml mounts this read-only into grow-worker
// specifically for this check — backups live on the same single disk as
// everything else here (confirmed: this host has no separate volume for
// them), so they're already counted in diskUsagePercent() below; this is
// purely to make how much of that usage is backups visible, per the
// 2026-12-22 ops brief ("include backup storage usage").
const BACKUP_DIR = '/backups';

function diskUsagePercent(): number {
  const d = statfsSync('/');
  const used = d.blocks - d.bfree;
  return Math.round((used / (used + d.bavail)) * 1000) / 10;
}

function dirSizeBytes(dir: string): number {
  let total = 0;
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return 0; // not mounted, or doesn't exist yet — not fatal, just unreported
  }
  for (const name of entries) {
    const full = join(dir, name);
    const st = statSync(full, { throwIfNoEntry: false });
    if (!st) continue;
    total += st.isDirectory() ? dirSizeBytes(full) : st.size;
  }
  return total;
}

function humanBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)}G`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)}M`;
  return `${Math.round(bytes / 1024)}K`;
}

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
  const pct = diskUsagePercent();
  const backupSize = humanBytes(dirSizeBytes(BACKUP_DIR));
  console.log(`Disk usage on /: ${pct}% (backups: ${backupSize})`);

  if (pct >= FAIL_PERCENT) {
    const msg = `Disk at ${pct}% — at or above the ${FAIL_PERCENT}% fail threshold`;
    console.error(msg);
    await recordCronHealth(false, `${pct}% used, backups: ${backupSize}`, msg);
    process.exitCode = 1;
    return;
  }

  if (pct >= WARN_PERCENT) {
    await recordCronHealth(true, `WARNING: ${pct}% used, backups: ${backupSize} — at or above the ${WARN_PERCENT}% warn threshold`, null);
    return;
  }

  await recordCronHealth(true, `${pct}% used, backups: ${backupSize}`, null);
}

main()
  .catch(async (err) => {
    console.error(err);
    await recordCronHealth(false, 'check failed to run', String(err?.message ?? err));
    process.exitCode = 1;
  })
  .finally(() => shutdown());
