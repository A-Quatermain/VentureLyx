/**
 * Venturelyx :: every-5-minutes uptime check (Part 2 of the 2026-12-22
 * ops brief) for venturelyx.com, app.venturelyx.com, api.venturelyx.com's
 * own /health, and the /growth-scan funnel page. Writes every check to
 * uptime_checks (070_uptime_checks.sql) for the admin health page, and
 * emails PLATFORM_ALERT_EMAIL once a target has failed two checks in a
 * row, then once more when it recovers.
 *
 * No separate "already alerted" state: both the down-alert and the
 * recovery-alert are derived from this table's own last few rows (see
 * alertTransition() below) rather than tracked in a second place that
 * could drift from what actually happened.
 *
 *   node dist/scripts/uptimeCheck.js
 *
 * Wired to crontab, every 5 minutes: `0,5,10,15,20,25,30,35,40,45,50,55
 * * * * * cd /opt/venturelyx && docker compose -f
 * infra/docker-compose.data.yml -f infra/docker-compose.workers.yml
 * --env-file infra/.env run --rm grow-worker node dist/scripts/uptimeCheck.js
 * >> /opt/venturelyx/logs/vx-uptime-check.log 2>&1`
 */
import { withPlatform, shutdown } from '../lib/db.js';
import { sendEmail } from '../lib/email.js';
import { uptimeDownEmail, uptimeRecoveredEmail } from '../lib/emailTemplates.js';

const TARGETS: Array<{ name: string; url: string }> = [
  { name: 'venturelyx.com', url: 'https://venturelyx.com/' },
  { name: 'app.venturelyx.com', url: 'https://app.venturelyx.com/' },
  { name: 'api.venturelyx.com/health', url: 'https://api.venturelyx.com/health' },
  { name: '/growth-scan', url: 'https://venturelyx.com/growth-scan' },
];
const TIMEOUT_MS = 10_000;
const ALERT_EMAIL = process.env.PLATFORM_ALERT_EMAIL ?? '';
const RETENTION_DAYS = 30;

async function checkOne(url: string): Promise<{ up: boolean; statusCode: number | null; responseMs: number; error: string | null }> {
  const started = Date.now();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const res = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    clearTimeout(timer);
    const responseMs = Date.now() - started;
    return { up: res.ok, statusCode: res.status, responseMs, error: res.ok ? null : `HTTP ${res.status}` };
  } catch (err) {
    return {
      up: false, statusCode: null, responseMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Looks at the two checks immediately before the one just inserted to
 *  decide whether to send a down alert (this check + the one before it
 *  are both down — consecutive failures just reached the brief's
 *  2-checks-in-a-row threshold) or a recovery alert (this check is up,
 *  and the two immediately before it were both down — meaning a down
 *  alert really was sent for that streak, not just a single blip under
 *  threshold). */
async function alertTransition(target: string, current: { up: boolean; error: string | null }): Promise<void> {
  if (!ALERT_EMAIL) return;

  const prior = await withPlatform((q) =>
    q.rows<{ up: boolean }>(
      `SELECT up FROM uptime_checks WHERE target = $1 ORDER BY checked_at DESC OFFSET 1 LIMIT 2`,
      [target],
    ),
  );

  if (!current.up && prior[0]?.up === false) {
    await withPlatform((q) => {
      const { subject, html, text } = uptimeDownEmail(target, current.error ?? 'unknown error');
      return sendEmail(q, { to: ALERT_EMAIL, subject, html, text, template: 'uptime_down' });
    });
    return;
  }

  if (current.up && prior[0]?.up === false && prior[1]?.up === false) {
    await withPlatform((q) => {
      const { subject, html, text } = uptimeRecoveredEmail(target);
      return sendEmail(q, { to: ALERT_EMAIL, subject, html, text, template: 'uptime_recovered' });
    });
  }
}

async function main() {
  for (const t of TARGETS) {
    const result = await checkOne(t.url);
    console.log(`${t.name}: ${result.up ? 'up' : 'DOWN'} (${result.statusCode ?? 'no response'}, ${result.responseMs}ms)${result.error ? ` — ${result.error}` : ''}`);

    await withPlatform((q) =>
      q.exec(
        `INSERT INTO uptime_checks (target, up, status_code, response_ms, error) VALUES ($1, $2, $3, $4, $5)`,
        [t.name, result.up, result.statusCode, result.responseMs, result.error],
      ),
    );

    try {
      await alertTransition(t.name, result);
    } catch (err) {
      console.error(`alert for ${t.name} failed:`, err);
    }
  }

  await withPlatform((q) => q.exec(`DELETE FROM uptime_checks WHERE checked_at < now() - ($1 || ' days')::interval`, [RETENTION_DAYS]));
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => shutdown());
