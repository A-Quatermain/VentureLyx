/**
 * Venturelyx :: in-app Help Center content. Source of truth is plain
 * markdown under docs/help/**\/*.md (edited like code, reviewed in PRs),
 * baked into the api image at build time (Dockerfile COPY docs/help) and
 * loaded into memory once at process start — a content-only edit needs
 * the same build+--force-recreate as a code change, never a live file
 * write from the running container.
 *
 * Frontmatter schema (see any docs/help/**\/*.md for a live example):
 *   title:   string, required
 *   section: 'getting-started' | 'modules' | 'security' | 'rules' | 'faq'
 *   module:  one of lib/moduleAccess.ts's gate keys, or null — only
 *            'modules' articles set this; it drives the client's
 *            "Not on your plan" badge (web/src/components/
 *            ModuleDisabledPage.tsx's MODULE_TIER is the shared source
 *            for tier/price, so the two never drift independently)
 *   order:   number, sort position within its section
 *   summary: one-line description, shown in lists and search results
 *
 * The slug is derived from the file path (e.g. modules/grow.md ->
 * "modules/grow"), never stored in frontmatter — one source of truth,
 * no risk of a copy-pasted article keeping its sibling's slug.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import matter from 'gray-matter';

export type HelpSection = 'getting-started' | 'modules' | 'security' | 'rules' | 'faq';

export interface HelpArticle {
  slug: string;
  title: string;
  section: HelpSection;
  module: string | null;
  order: number;
  summary: string;
  body: string; // raw markdown, rendered client-side
  toc: Array<{ id: string; text: string; level: number }>;
}

export type HelpArticleMeta = Omit<HelpArticle, 'body' | 'toc'>;

// Docker runtime (WORKDIR /app, CMD node dist/server.js): docs/help sits
// next to dist/, i.e. process.cwd()-relative. Local dev (tsx run from
// api/): docs/help is one level up, at the repo root. Try both rather
// than assuming one — this file has no way to know which process
// started it.
function resolveDocsDir(): string {
  const candidates = [join(process.cwd(), 'docs/help'), join(process.cwd(), '../docs/help')];
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new Error(`help docs directory not found — tried: ${candidates.join(', ')}`);
  return found;
}

function slugify(text: string): string {
  return text.toLowerCase().trim().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-');
}

function extractToc(body: string): HelpArticle['toc'] {
  const toc: HelpArticle['toc'] = [];
  for (const line of body.split('\n')) {
    const m = /^(#{2,3})\s+(.+)$/.exec(line.trim());
    if (m) {
      const [, hashes, text] = m;
      toc.push({ level: hashes!.length, text: text!.trim(), id: slugify(text!) });
    }
  }
  return toc;
}

function walkMarkdownFiles(dir: string, base: string = dir): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walkMarkdownFiles(full, base));
    else if (entry.endsWith('.md')) out.push(full);
  }
  return out;
}

function loadAll(): Map<string, HelpArticle> {
  const docsDir = resolveDocsDir();
  const map = new Map<string, HelpArticle>();
  for (const file of walkMarkdownFiles(docsDir)) {
    const raw = readFileSync(file, 'utf8');
    const { data, content } = matter(raw);
    const slug = file.slice(docsDir.length + 1).replace(/\.md$/, '').replace(/\\/g, '/');
    if (!data.title || !data.section) {
      throw new Error(`docs/help/${slug}.md is missing required frontmatter (title, section)`);
    }
    map.set(slug, {
      slug,
      title: String(data.title),
      section: data.section as HelpSection,
      module: data.module ?? null,
      order: Number(data.order ?? 0),
      summary: String(data.summary ?? ''),
      body: content.trim(),
      toc: extractToc(content),
    });
  }
  return map;
}

// Loaded once per process — see the file header on why a content edit
// needs a rebuild+restart rather than a live reload.
let cache: Map<string, HelpArticle> | null = null;
function getAll(): Map<string, HelpArticle> {
  if (!cache) cache = loadAll();
  return cache;
}

const SECTION_ORDER: HelpSection[] = ['getting-started', 'modules', 'security', 'rules', 'faq'];

export function listArticles(): HelpArticleMeta[] {
  const all = [...getAll().values()];
  all.sort((a, b) => SECTION_ORDER.indexOf(a.section) - SECTION_ORDER.indexOf(b.section) || a.order - b.order);
  return all.map(({ body, toc, ...meta }) => meta);
}

export function getArticle(slug: string): HelpArticle | null {
  return getAll().get(slug) ?? null;
}

export interface HelpSearchHit {
  slug: string;
  title: string;
  section: HelpSection;
  snippet: string;
}

// Deliberately simple: ~25 articles total, no need for anything beyond
// substring scoring. Title hits rank above body hits; a body hit's
// snippet is the surrounding ~80 chars so the result reads in context.
export function searchArticles(query: string): HelpSearchHit[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const hits: Array<HelpSearchHit & { score: number }> = [];
  for (const article of getAll().values()) {
    const titleIdx = article.title.toLowerCase().indexOf(q);
    const bodyIdx = article.body.toLowerCase().indexOf(q);
    if (titleIdx === -1 && bodyIdx === -1) continue;
    const score = (titleIdx !== -1 ? 10 : 0) + (bodyIdx !== -1 ? 1 : 0);
    let snippet = article.summary;
    if (bodyIdx !== -1) {
      const start = Math.max(0, bodyIdx - 40);
      snippet = `${start > 0 ? '…' : ''}${article.body.slice(start, bodyIdx + q.length + 40).replace(/\n/g, ' ')}…`;
    }
    hits.push({ slug: article.slug, title: article.title, section: article.section, snippet, score });
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.map(({ score, ...hit }) => hit);
}

// Exposed for the link-checker test — no other caller needs raw access.
export function allArticlesForTest(): HelpArticle[] {
  return [...getAll().values()];
}
