/**
 * Venturelyx :: one-off, run once. Fills company memory for Amber Cove
 * and AC of South Florida from their real websites — the first real
 * test of the "paste a URL" direct-fill path (routes/companyMemory.ts's
 * POST /company-memory/fill-from-url), using the exact same exported
 * htmlToText/draftMemoryFromText helpers rather than a reimplementation.
 * Run this way (not through the HTTP route) because there's no staff
 * browser session available to drive it, same reasoning as every other
 * one-off script this session.
 */
import { withPlatform, withTenant, shutdown } from '../lib/db.js';
import { resolveAIContext, logAiUsage } from '../lib/ai.js';
import { directFillFromOnboarding, getCompanyMemory } from '../lib/companyMemory.js';
import { htmlToText, draftMemoryFromText } from '../routes/companyMemory.js';

const TARGETS = [
  { orgId: '969e909c-3aab-4d6c-b312-7716487cddc7', name: 'Amber Cove', url: 'https://www.ambercove.us' },
  { orgId: 'afbde5e9-b728-4335-99ce-03ad7f62038c', name: 'AC of South Florida', url: 'https://www.acofsouthflorida.com' },
];

async function fillOne(orgId: string, name: string, url: string) {
  console.log(`\n=== ${name} (${url}) ===`);

  const existing = await withPlatform((q) => getCompanyMemory(q, orgId));
  if (existing) {
    console.log('  already has a company_memory row — skipping (would be refused anyway)');
    return;
  }

  let html: string;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { 'User-Agent': 'Venturelyx/1.0' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    html = await res.text();
  } catch (err) {
    console.error(`  FAILED to fetch: ${err instanceof Error ? err.message : err}`);
    return;
  }
  const pageText = htmlToText(html);
  console.log(`  fetched ${html.length} bytes of HTML, ${pageText.length} chars of text`);
  if (pageText.length < 50) {
    console.error('  page had almost no readable text — skipping');
    return;
  }

  const ctx = await withTenant({ orgId, userId: null, isStaff: false }, (q) => resolveAIContext(q, orgId, 'company_memory_fill'));
  if (ctx.capExceeded) {
    console.error('  this org\'s AI spend cap is already reached — skipping');
    return;
  }

  const fields = await draftMemoryFromText(orgId, name, pageText, ctx, (entry) =>
    withTenant({ orgId, userId: null, isStaff: false }, (q) => logAiUsage(q, { orgId, feature: 'company_memory_fill', ...entry })));

  console.log('  drafted fields:', Object.keys(fields).join(', ') || '(none — model found nothing to fill)');

  const row = await withTenant({ orgId, userId: null, isStaff: false }, (q) => directFillFromOnboarding(q, orgId, fields, null));
  console.log(`  saved as version ${row.version}`);
  for (const [k, v] of Object.entries(fields)) {
    console.log(`    ${k}: ${v}`);
  }
}

async function main() {
  for (const t of TARGETS) {
    await fillOne(t.orgId, t.name, t.url);
  }
  await shutdown();
}

main().catch((err) => { console.error(err); process.exit(1); });
