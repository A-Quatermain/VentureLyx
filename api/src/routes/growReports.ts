/**
 * Venturelyx :: Grow campaign reports — client-facing, inside the Grow
 * module. Business logic lives in lib/growReports.ts; this file is the
 * thin HTTP layer, plus the CSV/PDF rendering (rendering is presentation,
 * not business logic, so it stays here rather than in the lib).
 *
 * Every route is gated by the Grow module (moduleGate) and org-scoped
 * (RLS, same as everywhere else) — nothing here ever reaches another
 * org's data, a platform-internal cap, or a raw provider error string.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import PDFDocument from 'pdfkit';
import { audit } from '../lib/auth.js';
import { requireProvisioned } from '../plugins/context.js';
import { moduleGate } from '../lib/moduleAccess.js';
import {
  getOrgSummary, getCampaignReport, getContactRowsForCsv, type OrgSummary, type CampaignReport,
} from '../lib/growReports.js';

function csvEscape(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildCsv(rows: Awaited<ReturnType<typeof getContactRowsForCsv>>): string {
  const header = ['email', 'campaign', 'status', 'last_sent', 'last_event', 'verification'];
  const lines = [header.join(',')];
  for (const r of rows) {
    lines.push([
      csvEscape(r.email), csvEscape(r.campaign), csvEscape(r.status),
      csvEscape(r.lastSent), csvEscape(r.lastEvent), csvEscape(r.verification ?? 'unverified'),
    ].join(','));
  }
  return lines.join('\n');
}

// A compact bar chart drawn with pdfkit's own vector primitives — no
// charting library, no native deps, just rects sized off the data's own
// max. Good enough for a report; not trying to be a dashboard widget.
function drawDailyChart(doc: PDFKit.PDFDocument, series: CampaignReport['dailySeries'], x: number, y: number, width: number, height: number) {
  if (series.length === 0) {
    doc.fontSize(9).fillColor('#888').text('No send activity in the last 30 days.', x, y);
    return;
  }
  const maxVal = Math.max(1, ...series.map((d) => Math.max(d.sent, d.bounced)));
  const barWidth = Math.max(2, Math.floor(width / series.length) - 2);
  series.forEach((d, i) => {
    const bx = x + i * (barWidth + 2);
    const sentH = (d.sent / maxVal) * height;
    const bouncedH = (d.bounced / maxVal) * height;
    doc.rect(bx, y + height - sentH, Math.max(1, Math.floor(barWidth / 2)), sentH).fill('#2563eb');
    doc.rect(bx + Math.ceil(barWidth / 2), y + height - bouncedH, Math.max(1, Math.floor(barWidth / 2)), bouncedH).fill('#dc2626');
  });
  doc.fillColor('#000').fontSize(8).text('blue = sent, red = bounced', x, y + height + 4);
}

function renderCampaignSection(doc: PDFKit.PDFDocument, report: CampaignReport) {
  doc.addPage();
  doc.fontSize(16).fillColor('#000').text(report.name, { underline: true });
  doc.fontSize(10).fillColor('#555').text(`Status: ${report.status}`);
  doc.moveDown(0.5);

  doc.fontSize(12).fillColor('#000').text('Contacts');
  doc.fontSize(10).fillColor('#333').text(
    `Total: ${report.contacts.total} · Verified: ${report.contacts.verified} · Unverified: ${report.contacts.unverified} · ` +
    `Held (risky): ${report.contacts.held} · Suppressed: ${report.contacts.suppressed}`,
  );
  doc.moveDown(0.5);

  doc.fontSize(12).fillColor('#000').text('Sending');
  doc.fontSize(10).fillColor('#333').text(
    `Sent: ${report.sending.sent} · Delivered: not tracked · Bounced (hard): ${report.sending.bouncedHard} · ` +
    `Bounced (soft): ${report.sending.bouncedSoft} · Replied: ${report.sending.replied} · ` +
    `Unsubscribed: ${report.sending.unsubscribed} · Remaining: ${report.sending.remaining}`,
  );
  doc.moveDown(0.5);

  doc.fontSize(12).fillColor('#000').text('Pace');
  doc.fontSize(10).fillColor('#333').text(
    `Daily limit: ${report.dailyLimit}/day · Estimated finish: ${report.estimatedFinishDate ?? 'n/a'}`,
  );
  doc.moveDown(0.5);

  doc.fontSize(12).fillColor('#000').text('Why it\'s paused or slow');
  for (const reason of report.whyPausedOrSlow) {
    doc.fontSize(10).fillColor('#333').text(`• ${reason}`);
  }
  doc.moveDown(0.5);

  doc.fontSize(12).fillColor('#000').text('Mailbox health');
  for (const mb of report.mailboxHealth) {
    doc.fontSize(10).fillColor('#333').text(
      `${mb.address} — ${mb.bounceRatePct === null ? 'not enough data yet' : `${mb.bounceRatePct}% bounce (safe limit ${mb.safeLimitPct}%)`}, ` +
      `${mb.currentCap}/${mb.steadyCap} daily cap, ${mb.stepsDown > 0 ? `${mb.stepsDown} step(s) down from warmup` : 'fully warmed up'}`,
    );
  }
  doc.moveDown(0.5);

  doc.fontSize(12).fillColor('#000').text('Sends / bounces per day (last 30 days)');
  drawDailyChart(doc, report.dailySeries, doc.x, doc.y + 4, 480, 80);
}

async function renderPdf(orgName: string, summary: OrgSummary, reports: CampaignReport[]): Promise<Buffer> {
  const doc = new PDFDocument({ margin: 40 });
  const chunks: Buffer[] = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  doc.fontSize(20).text('Grow campaign report');
  doc.fontSize(12).fillColor('#555').text(orgName);
  doc.fontSize(10).fillColor('#888').text(new Date().toISOString().slice(0, 10));
  doc.moveDown(1);
  doc.fontSize(12).fillColor('#000').text(
    `${summary.totals.campaigns} campaign(s) · ${summary.totals.contacts.toLocaleString()} total contacts · ` +
    `${summary.totals.sent.toLocaleString()} sent · ${(summary.totals.bouncedHard + summary.totals.bouncedSoft).toLocaleString()} bounced · ` +
    `${summary.totals.replied.toLocaleString()} replied · ${summary.totals.unsubscribed.toLocaleString()} unsubscribed`,
  );

  for (const report of reports) renderCampaignSection(doc, report);

  doc.end();
  return done;
}

export default async function growReportsRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireProvisioned);
  app.addHook('preHandler', moduleGate('grow', false));

  app.get('/grow/reports', async (req) => {
    req.requireRole('viewer');
    return req.db((q) => getOrgSummary(q, req.ctx.orgId!));
  });

  app.get('/grow/reports/:campaignId', async (req, reply) => {
    req.requireRole('viewer');
    const { campaignId } = z.object({ campaignId: z.string().uuid() }).parse(req.params);
    const report = await req.db((q) => getCampaignReport(q, campaignId));
    if (!report) return reply.callNotFound();
    return report;
  });

  app.get('/grow/reports/csv', async (req, reply) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const orgId = req.ctx.orgId!;

    const rows = await req.db((q) => getContactRowsForCsv(q, orgId));
    await req.db((q) => audit(q, {
      orgId, actorUser: sess.user_id, action: 'grow_reports.csv_downloaded', ip: req.ip, diff: { row_count: rows.length },
    }));

    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="grow-contacts-${new Date().toISOString().slice(0, 10)}.csv"`);
    return buildCsv(rows);
  });

  app.get('/grow/reports/pdf', async (req, reply) => {
    req.requireRole('admin');
    const sess = req.requireAuth();
    const orgId = req.ctx.orgId!;

    const summary = await req.db((q) => getOrgSummary(q, orgId));
    const reports: CampaignReport[] = [];
    for (const c of summary.campaigns) {
      const report = await req.db((q) => getCampaignReport(q, c.id));
      if (report) reports.push(report);
    }
    await req.db((q) => audit(q, {
      orgId, actorUser: sess.user_id, action: 'grow_reports.pdf_downloaded', ip: req.ip, diff: { campaign_count: reports.length },
    }));

    const pdf = await renderPdf(summary.orgName, summary, reports);
    reply.header('Content-Type', 'application/pdf');
    reply.header('Content-Disposition', `attachment; filename="grow-report-${new Date().toISOString().slice(0, 10)}.pdf"`);
    return reply.send(pdf);
  });
}
