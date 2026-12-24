/**
 * Venturelyx :: founder metrics — staff-only (Part 4 of the 2026-12-24
 * brief). Same staff-only-means-404 posture as routes/admin.ts (see that
 * file's own header) — this is a separate file only so admin.ts doesn't
 * keep growing, not a different access model.
 *
 * Computation itself lives in lib/adminMetrics.ts, so it can be exercised
 * directly in a test script without going through HTTP/staff auth.
 */
import type { FastifyInstance } from 'fastify';
import { withPlatform } from '../lib/db.js';
import { requireStaffOrNotFound } from '../lib/staffGuard.js';
import { computeFounderMetrics } from '../lib/adminMetrics.js';
import { auditAdmin } from './admin.js';

export default async function adminMetricsRoutes(app: FastifyInstance) {
  app.get('/admin/metrics', async (req, reply) => {
    if (!requireStaffOrNotFound(req, reply)) return;

    return withPlatform(async (q) => {
      await auditAdmin(q, req, 'admin.metrics.view');
      return computeFounderMetrics(q);
    });
  });
}
