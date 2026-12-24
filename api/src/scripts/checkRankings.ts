/**
 * Venturelyx :: SERP rank check for every tracked ScaleSEO keyword.
 *
 *   node dist/scripts/checkRankings.js
 *
 * Dormant until DATAFORSEO_LOGIN/DATAFORSEO_PASSWORD are set
 * (lib/rankCheck.ts) — exits 0 immediately, no cron_health row written,
 * same "not configured yet" posture as every other optional integration
 * in this codebase. Once configured, for every org's seo_keywords where
 * is_tracked, checks today's Google organic position via DataForSEO and
 * records it in seo_rankings, computing `previous` from whatever that
 * keyword's most recent prior row was (not assumed to be exactly
 * yesterday — a weekly check schedule would make that wrong).
 *
 * Tenant-scoped per org (withTenant, userId: null, isStaff: false) —
 * same pattern as scripts/sendTrialNudges.ts and scripts/
 * buildDailyCycle.ts — even though the list of which orgs/keywords to
 * check is read with withPlatform first, same as those two scripts do.
 *
 * Add to the host's own crontab (see scripts/buildDailyCycle.ts's header
 * for why the host's own, not sudo's), once daily, well outside any
 * owner's working hours — this is a candidate line, not yet added:
 *   30 6 * * * cd /opt/venturelyx && docker compose -f infra/docker-compose.data.yml
 *   -f infra/docker-compose.workers.yml --env-file infra/.env run --rm grow-worker
 *   node dist/scripts/checkRankings.js >> /opt/venturelyx/logs/vx-rank-check.log 2>&1
 */
import { withTenant, withPlatform, shutdown } from '../lib/db.js';
import { checkKeywordRanking, RANK_CHECK_CONFIGURED, type RankCheckLocation } from '../lib/rankCheck.js';

const JOB_NAME = 'rank_check';

interface TrackedKeywordRow {
  id: string;
  phrase: string;
  site_url: string;
  loc_name: string | null;
  loc_region: string | null;
  loc_country: string | null;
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

async function checkOrgKeywords(orgId: string): Promise<{ checked: number; failed: number }> {
  return withTenant({ orgId, userId: null, isStaff: false }, async (q) => {
    const keywords = await q.rows<TrackedKeywordRow>(
      `SELECT k.id, k.phrase, s.url AS site_url,
              l.name AS loc_name, l.region AS loc_region, l.country AS loc_country
         FROM seo_keywords k
         JOIN seo_sites s ON s.id = k.site_id
    LEFT JOIN locations l ON l.id = k.location_id
        WHERE k.is_tracked`,
    );

    let checked = 0;
    let failed = 0;

    for (const kw of keywords) {
      const location: RankCheckLocation | null = kw.loc_name && kw.loc_country
        ? { name: kw.loc_name, region: kw.loc_region, country: kw.loc_country }
        : null;

      const result = await checkKeywordRanking(kw.phrase, kw.site_url, location);
      if (!result) { failed++; continue; }

      const prev = await q.one<{ position: string | null }>(
        `SELECT position FROM seo_rankings
          WHERE keyword_id = $1 AND engine = 'google'
          ORDER BY checked_on DESC LIMIT 1`,
        [kw.id],
      );

      await q.exec(
        `INSERT INTO seo_rankings (org_id, keyword_id, engine, position, previous, url, serp_features, checked_on)
         VALUES (app.current_org(), $1, 'google', $2, $3, $4, $5, current_date)
         ON CONFLICT (keyword_id, engine, checked_on) DO UPDATE SET
           position = EXCLUDED.position, previous = EXCLUDED.previous,
           url = EXCLUDED.url, serp_features = EXCLUDED.serp_features`,
        [kw.id, result.position, prev?.position ?? null, result.url, result.serpFeatures],
      );
      checked++;
    }

    return { checked, failed };
  });
}

async function main() {
  if (!RANK_CHECK_CONFIGURED) {
    console.log('Rank check: DATAFORSEO_LOGIN/DATAFORSEO_PASSWORD not set — nothing to do.');
    return;
  }

  const orgIds = await withPlatform((q) =>
    q.rows<{ org_id: string }>(
      `SELECT DISTINCT org_id FROM seo_keywords WHERE is_tracked`,
    ),
  );

  console.log(`Rank check: ${orgIds.length} org(s) with tracked keywords.`);

  let totalChecked = 0;
  let totalFailed = 0;
  const orgErrors: string[] = [];

  for (const { org_id } of orgIds) {
    try {
      const { checked, failed } = await checkOrgKeywords(org_id);
      totalChecked += checked;
      totalFailed += failed;
    } catch (err) {
      console.error(`  org ${org_id}: FAILED`, err);
      orgErrors.push(org_id);
    }
  }

  const detail = `${totalChecked} checked, ${totalFailed} failed, ${orgErrors.length} org(s) errored`;
  console.log(`Rank check: ${detail}`);
  await recordCronHealth(orgErrors.length === 0, detail, orgErrors.length ? `org(s) failed: ${orgErrors.join(', ')}` : null);
}

main()
  .catch(async (err) => {
    console.error(err);
    if (RANK_CHECK_CONFIGURED) await recordCronHealth(false, 'check failed to run', String(err?.message ?? err));
    process.exitCode = 1;
  })
  .finally(() => shutdown());
