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

// SEO/AI-search task: a hand-picked subset safe to publish unauthenticated
// at venturelyx.com/resources — generic product-education content only.
// Deliberately excludes modules/billing.md, modules/meta-pixel-
// conversions-api.md and modules/verify-emails-zerobounce.md (in-app
// account/integration setup guides, not marketing content) and the whole
// security/ and rules/ sections. Owner decision, not something to extend
// without asking again.
export const PUBLIC_HELP_SLUGS = [
  'getting-started/logging-in',
  'getting-started/switching-orgs',
  'getting-started/team-and-roles',
  'getting-started/company-profile',
  'getting-started/where-things-live',
  'modules/command-center',
  'modules/operate',
  'modules/respond-to-leads-faster',
  'modules/scaleseo',
  'modules/leadsource',
  'modules/grow',
  'modules/ai-team',
  'modules/reviews',
  'modules/get-more-google-reviews',
  'modules/build',
  'faq/faq',
];

export default async function helpRoutes(app: FastifyInstance) {
  // Public, unauthenticated — venturelyx.com/resources reads these at
  // request time (no build-time baking, unlike the marketing copy pages)
  // so an article edit ships the next time the api image restarts, same
  // as every other help article.
  app.get('/public/help', async () => {
    return listArticles().filter((a) => PUBLIC_HELP_SLUGS.includes(a.slug));
  });

  app.get('/public/help/*', async (req, reply) => {
    const slug = (req.params as { '*': string })['*'];
    if (!PUBLIC_HELP_SLUGS.includes(slug)) return reply.callNotFound();
    const article = getArticle(slug);
    if (!article) return reply.callNotFound();
    return article;
  });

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
