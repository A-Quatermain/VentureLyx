/**
 * Venturelyx :: generic job_queue claim/finish helpers for a Node worker.
 *
 * job_queue (001_platform_core.sql) already has two real consumers —
 * workers/seo/db.py and workers/leadsource/db.py — but both are Python;
 * this is the first Node one (api/src/worker/growWorker.ts's export
 * pass). Translated from workers/seo/db.py's claim_job/finish_job/
 * reap_stalled as directly as the two languages allow, so all three
 * consumers treat retries, backoff, and stalled jobs the same way.
 */
import { withPlatform, type Querier } from './db.js';

export interface ClaimedJob<P = Record<string, unknown>> {
  id: number;
  org_id: string | null;
  kind: string;
  payload: P;
  attempts: number;
  max_attempts: number;
}

export async function claimJob<P = Record<string, unknown>>(
  kinds: string[], workerId: string,
): Promise<ClaimedJob<P> | null> {
  return withPlatform((q) =>
    q.one<ClaimedJob<P>>(
      `UPDATE job_queue
          SET state = 'running', locked_by = $1, locked_at = now(),
              heartbeat_at = now(), started_at = COALESCE(started_at, now()),
              attempts = attempts + 1
        WHERE id = (
          SELECT id FROM job_queue
           WHERE state = 'queued' AND run_after <= now() AND kind = ANY($2)
           ORDER BY priority, run_after
             FOR UPDATE SKIP LOCKED LIMIT 1
        )
      RETURNING id, org_id, kind, payload, attempts, max_attempts`,
      [workerId, kinds],
    ),
  );
}

export async function finishJob(jobId: number, error: string | null): Promise<void> {
  await withPlatform((q: Querier) => {
    if (error === null) {
      return q.exec(
        `UPDATE job_queue SET state = 'succeeded', finished_at = now(), last_error = NULL WHERE id = $1`,
        [jobId],
      );
    }
    // Exponential backoff, same curve as the Python workers: 1min *
    // 3^attempts. Exhausted retries land in 'dead', not endlessly
    // 'queued' again, so a permanently-broken job is visibly stuck
    // rather than silently retried forever.
    return q.exec(
      `UPDATE job_queue
          SET state = CASE WHEN attempts >= max_attempts THEN 'dead'::app.job_state ELSE 'queued'::app.job_state END,
              run_after = now() + (interval '1 minute' * power(3, attempts)),
              last_error = $2,
              finished_at = CASE WHEN attempts >= max_attempts THEN now() ELSE NULL END,
              locked_by = NULL, locked_at = NULL
        WHERE id = $1`,
      [jobId, error.slice(0, 4000)],
    );
  });
}

/** Requeues jobs of THIS worker's own kinds whose heartbeat has gone
 *  stale — scoped by kind so this worker's reaper never reclaims a
 *  different worker type's still-genuinely-running job (the exact bug
 *  workers/seo/db.py's reap_stalled() header describes hitting live). */
export async function reapStalledJobs(kinds: string[], staleMinutes = 30): Promise<number> {
  const n = await withPlatform((q) =>
    q.exec(
      `UPDATE job_queue
          SET state = CASE WHEN attempts >= max_attempts THEN 'dead'::app.job_state ELSE 'queued'::app.job_state END,
              locked_by = NULL, locked_at = NULL,
              finished_at = CASE WHEN attempts >= max_attempts THEN now() ELSE NULL END,
              last_error = CASE
                WHEN attempts >= max_attempts THEN 'dead: reclaimed too many times in a row (heartbeat kept going stale)'
                ELSE 'reclaimed: worker heartbeat stopped'
              END
        WHERE state = 'running' AND kind = ANY($1)
          AND heartbeat_at < now() - (interval '1 minute' * $2)`,
      [kinds, staleMinutes],
    ),
  );
  return n;
}
