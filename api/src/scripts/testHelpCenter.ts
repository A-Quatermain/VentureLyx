/**
 * Venturelyx :: Help Center verification script, same convention as the
 * other test*.ts scripts. Covers:
 *   - every slug AppShell.tsx's HELP_ROUTE_MAP ("?" header link) points
 *     at resolves to a real article — read straight out of the actual
 *     component source, not a hand-copied list that could silently drift
 *   - every internal /help/<slug> link inside any article body resolves
 *     to a real article (no broken links)
 *   - search returns the expected hits for a few known queries
 *   - every article has valid, complete frontmatter (implicitly — a
 *     missing title/section throws during load, which this script
 *     would surface as a hard failure before any check() even runs)
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listArticles, getArticle, searchArticles, allArticlesForTest } from '../lib/helpDocs.js';

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { passed++; console.log(`  ok   ${name}`); }
  else { failed++; console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
}

function findRepoRoot(): string {
  // This script runs from api/ (tsx) or /app (docker) — either way,
  // web/src/components/AppShell.tsx is one level up from api/.
  const candidates = [join(process.cwd(), '..'), process.cwd()];
  return candidates.find((c) => {
    try { readFileSync(join(c, 'web/src/components/AppShell.tsx'), 'utf8'); return true; } catch { return false; }
  }) ?? candidates[0]!;
}

async function main() {
  console.log('Help Center verification\n');

  const articles = listArticles();
  console.log(`-- ${articles.length} articles loaded --`);
  check('at least 15 articles exist', articles.length >= 15, String(articles.length));

  console.log('\n-- every "?" header link resolves to a real article --');
  const repoRoot = findRepoRoot();
  const appShellSrc = readFileSync(join(repoRoot, 'web/src/components/AppShell.tsx'), 'utf8');
  const routeMapMatch = /HELP_ROUTE_MAP[^[]*\[([\s\S]*?)\n\];/.exec(appShellSrc);
  check('HELP_ROUTE_MAP found in AppShell.tsx', !!routeMapMatch);
  const slugs = [...(routeMapMatch?.[1] ?? '').matchAll(/slug:\s*'([^']+)'/g)].map((m) => m[1]!);
  check('HELP_ROUTE_MAP has entries', slugs.length > 0, String(slugs.length));
  for (const slug of slugs) {
    check(`"?" target /help/${slug} resolves`, !!getArticle(slug), 'missing article');
  }
  // The map's own fallback — clicking "?" with no route match lands on
  // the Help Center index itself, which always exists (it's a page, not
  // an article) — nothing to check against getArticle for that case.

  console.log('\n-- no broken internal /help/<slug> links in any article body --');
  const linkPattern = /\]\(\/help\/([a-z0-9/_-]+)\)/g;
  let totalLinks = 0;
  for (const article of allArticlesForTest()) {
    for (const m of article.body.matchAll(linkPattern)) {
      totalLinks++;
      const target = m[1]!;
      check(`${article.slug} -> /help/${target}`, !!getArticle(target), 'target article missing');
    }
  }
  check('at least one internal link exists to actually test the checker', totalLinks > 0, String(totalLinks));

  console.log('\n-- search --');
  const growHits = searchArticles('circuit breaker');
  check('search finds the Grow article for a body-only term', growHits.some((h) => h.slug === 'modules/grow'));
  const titleHits = searchArticles('ScaleSEO');
  check('search finds an article by title', titleHits.some((h) => h.slug === 'modules/scaleseo'));
  check('search ranks a title hit above a body-only hit', titleHits[0]?.slug === 'modules/scaleseo');
  check('a nonsense query returns no hits', searchArticles('zzzxqnonexistentterm').length === 0);
  check('a 1-character query returns no hits (too short to be useful)', searchArticles('a').length === 0);

  console.log('\n-- every module guide declares a real module gate key or null --');
  const VALID_MODULE_KEYS = new Set(['operate', 'scaleseo', 'grow', 'leadsource', 'reviews', 'ai_team', 'build', null]);
  for (const a of articles.filter((a) => a.section === 'modules')) {
    check(`${a.slug} module key "${a.module}" is valid`, VALID_MODULE_KEYS.has(a.module));
  }

  console.log(`\n${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => { console.error(err); process.exit(1); });
