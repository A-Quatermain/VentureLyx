/**
 * Venturelyx :: "Export all data" (Settings > Data), Part 1 of the
 * data-export/account-deletion brief (2026-12-22).
 *
 * Deliberately NOT "every table with an org_id column" the way
 * orgDelete.ts's row-counting is — that includes a lot of internal
 * plumbing (job_queue, signals, seo_pages/seo_links crawl internals,
 * grow_events/grow_link_clicks tracking logs) an owner asking for "my
 * data" almost certainly doesn't mean. EXPORT_TABLES is a curated,
 * maintained list of the genuinely business-facing tables instead — add
 * to it when a new one of those ships, same spirit as MODULE_KEYS in
 * routes/admin.ts.
 *
 * Column selection is still dynamic (information_schema, like
 * orgDelete.ts's table enumeration) so a table doesn't need a hand-kept
 * column list here too — only EXCLUDE_COLUMN_RE needs to stay accurate,
 * same "settings without secrets" requirement the brief asked for: any
 * column holding encrypted credential material or a token/password hash
 * is stripped, at the column level, from every table uniformly.
 */
import { ZipArchive } from 'archiver';
import { randomBytes } from 'node:crypto';
import type { Querier } from './db.js';
import { withTenant } from './db.js';
import { hashToken } from './auth.js';
import { putObject } from './objectStore.js';
import { sendEmail } from './email.js';
import { dataExportReadyEmail, dataExportFailedEmail } from './emailTemplates.js';

const EXPORT_BUCKET = 'venturelyx-exports';
const DOWNLOAD_TTL_HOURS = 72;
// The download itself streams straight from the API (MinIO access lives
// there), not a web page that wraps it — same reasoning
// GOOGLE_OAUTH_REDIRECT_URI's own default already uses for an
// api.venturelyx.com link built server-side.
const PUBLIC_API_BASE_URL = process.env.PUBLIC_API_BASE_URL ?? 'https://api.venturelyx.com/v1';

const EXPORT_TABLES: Array<{ table: string; file: string }> = [
  { table: 'locations', file: 'locations' },
  { table: 'catalog_items', file: 'services' },
  { table: 'party_contacts', file: 'contact_methods' },
  { table: 'attribution_touches', file: 'lead_sources' },
  { table: 'deals', file: 'deals' },
  { table: 'pipelines', file: 'pipelines' },
  { table: 'quotes', file: 'quotes' },
  { table: 'quote_lines', file: 'quote_lines' },
  { table: 'invoices', file: 'invoices' },
  { table: 'invoice_lines', file: 'invoice_lines' },
  { table: 'payments', file: 'payments' },
  { table: 'expenses', file: 'expenses' },
  { table: 'work_orders', file: 'jobs' },
  { table: 'work_order_lines', file: 'job_lines' },
  { table: 'timeline_events', file: 'timeline' },
  { table: 'reviews', file: 'reviews' },
  { table: 'grow_campaigns', file: 'campaigns' },
  { table: 'grow_contacts', file: 'campaign_contacts' },
  { table: 'grow_enrollments', file: 'campaign_enrollments' },
  { table: 'grow_messages', file: 'campaign_messages' },
  { table: 'leadsource_leads', file: 'leadsource_leads' },
  { table: 'audit_log', file: 'activity_log' },
  { table: 'documents', file: 'documents' },
  { table: 'files', file: 'files' },
];

// parties holds both contacts and leads (is_lead flag) — split into two
// files on export since the brief names them as separate things, even
// though they're one table internally.
const PARTY_SPLITS: Array<{ file: string; where: string }> = [
  { file: 'contacts', where: 'is_lead = false' },
  { file: 'leads', where: 'is_lead = true' },
];

// Credential material and token/password hashes, wherever they show up —
// column-level, not table-level, so the rest of a table that also has a
// credential column (integrations.status, say) isn't thrown out with it.
const EXCLUDE_COLUMN_RE = /(_enc|_iv|_tag|_hash)$/;

function csvEscape(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function rowsToCsv(rows: Array<Record<string, unknown>>, columns: string[]): string {
  const lines = [columns.join(',')];
  for (const row of rows) lines.push(columns.map((c) => csvEscape(row[c])).join(','));
  return lines.join('\n');
}

async function columnsOf(q: Querier, table: string): Promise<string[]> {
  const rows = await q.rows<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1
      ORDER BY ordinal_position`,
    [table],
  );
  return rows.map((r) => r.column_name).filter((c) => !EXCLUDE_COLUMN_RE.test(c));
}

async function exportTableCsv(q: Querier, table: string, where?: string): Promise<string> {
  const columns = await columnsOf(q, table);
  const rows = await q.rows<Record<string, unknown>>(
    `SELECT ${columns.map((c) => `"${c}"`).join(', ')} FROM "${table}"${where ? ` WHERE ${where}` : ''}`,
  );
  return rowsToCsv(rows, columns);
}

/** Runs inside the caller's own tenant transaction (withTenant) — builds
 *  the whole ZIP in memory. Org data at this scale (a single local
 *  service business, not an enterprise with millions of rows) comfortably
 *  fits; revisit with streaming if that stops being true. */
async function buildExportZip(q: Querier, orgId: string): Promise<Buffer> {
  const archive = new ZipArchive({ zlib: { level: 9 } });
  const chunks: Buffer[] = [];
  archive.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    archive.on('end', () => resolve(Buffer.concat(chunks)));
    archive.on('error', reject);
  });

  const org = await q.one<Record<string, unknown>>(
    `SELECT id, name, legal_name, slug, status, vertical, website_url, region,
            postal_code, modules, created_at
       FROM organizations WHERE id = $1`,
    [orgId],
  );
  archive.append(JSON.stringify(org ?? {}, null, 2), { name: 'settings.json' });

  for (const split of PARTY_SPLITS) {
    const csv = await exportTableCsv(q, 'parties', split.where);
    archive.append(csv, { name: `${split.file}.csv` });
  }

  for (const { table, file } of EXPORT_TABLES) {
    const csv = await exportTableCsv(q, table);
    archive.append(csv, { name: `${file}.csv` });
  }

  const team = await q.rows(
    `SELECT u.email, u.full_name, m.role, m.created_at AS member_since
       FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.org_id = $1 ORDER BY m.created_at`,
    [orgId],
  );
  archive.append(rowsToCsv(team, ['email', 'full_name', 'role', 'member_since']), { name: 'team.csv' });

  const readme = [
    'Venturelyx data export',
    '',
    `Organization: ${org?.name ?? orgId}`,
    `Generated: ${new Date().toISOString()}`,
    '',
    'Each file is one table from your account. Internal/operational data',
    '(background jobs, crawl logs, raw tracking events) and anything',
    'encrypted or credential-shaped is left out on purpose — this is your',
    'business data, not a database dump. Contact support if something you',
    "expected to see here is missing.",
  ].join('\n');
  archive.append(readme, { name: 'README.txt' });

  await archive.finalize();
  return done;
}

/** Called by the worker (api/src/worker/growWorker.ts's export pass) once
 *  it claims an 'org.data_export' job — never from an HTTP request
 *  directly, same division as every other job_queue consumer in this
 *  app. Every per-org step runs through withTenant, never withPlatform/
 *  isStaff, per this task's own hard rule: a background job touching one
 *  org's data is tenant-scoped like any request would be, not staff-wide. */
export async function runDataExport(orgId: string, exportId: string): Promise<void> {
  try {
    const zip = await withTenant({ orgId, userId: null, isStaff: false }, (q) => buildExportZip(q, orgId));

    const token = randomBytes(32).toString('hex');
    const objectKey = `${orgId}/${exportId}.zip`;
    await putObject(EXPORT_BUCKET, objectKey, zip, 'application/zip');

    const orgRow = await withTenant({ orgId, userId: null, isStaff: false }, (q) =>
      q.one<{ name: string }>(`SELECT name FROM organizations WHERE id = $1`, [orgId]),
    );
    const requester = await withTenant({ orgId, userId: null, isStaff: false }, (q) =>
      q.one<{ email: string | null }>(
        `SELECT u.email FROM org_data_exports e JOIN users u ON u.id = e.requested_by WHERE e.id = $1`,
        [exportId],
      ),
    );

    await withTenant({ orgId, userId: null, isStaff: false }, (q) =>
      q.exec(
        `UPDATE org_data_exports
            SET status = 'done', object_key = $2, download_token_hash = $3,
                expires_at = now() + ($4 || ' hours')::interval, finished_at = now()
          WHERE id = $1`,
        [exportId, objectKey, hashToken(token), DOWNLOAD_TTL_HOURS],
      ),
    );

    if (requester?.email) {
      const downloadUrl = `${PUBLIC_API_BASE_URL.replace(/\/$/, '')}/data-exports/${exportId}/download?token=${token}`;
      const { subject, html, text } = dataExportReadyEmail(orgRow?.name ?? 'your business', downloadUrl, DOWNLOAD_TTL_HOURS);
      await withTenant({ orgId, userId: null, isStaff: false }, (q) =>
        sendEmail(q, { to: requester.email!, subject, html, text, template: 'data_export_ready', orgId }),
      );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await withTenant({ orgId, userId: null, isStaff: false }, async (q) => {
      await q.exec(
        `UPDATE org_data_exports SET status = 'failed', error = $2, finished_at = now() WHERE id = $1`,
        [exportId, message],
      );
      const requester = await q.one<{ email: string | null; name: string }>(
        `SELECT u.email, o.name FROM org_data_exports e
           JOIN users u ON u.id = e.requested_by
           JOIN organizations o ON o.id = e.org_id
          WHERE e.id = $1`,
        [exportId],
      );
      if (requester?.email) {
        const { subject, html, text } = dataExportFailedEmail(requester.name);
        await sendEmail(q, { to: requester.email, subject, html, text, template: 'data_export_failed', orgId });
      }
    });
    throw err;
  }
}
