/**
 * Venturelyx :: Help Center. Members-only (any authenticated user, no
 * role or module restriction — the brief is explicit that every article
 * is visible to every member; module gating is a client-side "Not on
 * your plan" badge, not an access control, since explaining what Grow
 * does is exactly what should convince someone to turn it on).
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { listArticles, getArticle, searchArticles } from '../lib/helpDocs.js';

export default async function helpRoutes(app: FastifyInstance) {
  app.get('/help/articles', async (req) => {
    req.requireAuth();
    return listArticles();
  });

  app.get('/help/articles/*', async (req, reply) => {
    req.requireAuth();
    const slug = (req.params as { '*': string })['*'];
    const article = getArticle(slug);
    if (!article) return reply.callNotFound();
    return article;
  });

  app.get('/help/search', async (req) => {
    req.requireAuth();
    const { q } = z.object({ q: z.string().max(200).default('') }).parse(req.query);
    return searchArticles(q);
  });
}
