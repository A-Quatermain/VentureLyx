/**
 * Venturelyx :: public LeadSource state list — venturelyx.com/features/
 * leadsource reads this at request time to list covered states, instead
 * of a hardcoded "Florida only" claim that goes stale the moment a new
 * state goes live. Deliberately a separate file/registration from
 * routes/leadsource.ts: that file's leadSourceRoutes() puts
 * app.addHook('preHandler', requireProvisioned) as its very first line,
 * which — Fastify applies a hook to every route in the same encapsulated
 * plugin instance regardless of where in the function body it's called —
 * would gate this too if it lived there. No org context exists on the
 * public marketing site anyway, so this can never be a per-org route.
 */
import type { FastifyInstance } from 'fastify';
import { getStateCatalog } from '../lib/leadSourceStateCatalog.js';

export default async function publicLeadSourceRoutes(app: FastifyInstance) {
  app.get('/public/leadsource/states', async (req) => {
    const catalog = await req.db((q) => getStateCatalog(q));
    return {
      live: catalog.filter((c) => c.access === 'available').map((c) => ({ state: c.state, name: c.name })),
      coming_soon: catalog.filter((c) => c.access === 'planned').map((c) => ({ state: c.state, name: c.name })),
    };
  });
}
