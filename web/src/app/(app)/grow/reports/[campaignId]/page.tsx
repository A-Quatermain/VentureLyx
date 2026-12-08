'use client';

import { useParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft } from '@phosphor-icons/react';
import { useApi } from '@/lib/useApi';
import type { GrowCampaignReport, GrowReportDailyPoint } from '@/lib/types';
import { Card } from '@/components/ui/Card';
import { Bar } from '@/components/ui/Bar';
import { Skeleton } from '@/components/ui/Skeleton';
import { PageHeader } from '@/components/Primitives';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="font-mono text-xl font-semibold tabular-nums tracking-tight">{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}

// Plain SVG bars, sized off the series' own max — no charting library.
function DailyChart({ series }: { series: GrowReportDailyPoint[] }) {
  if (series.length === 0) {
    return <p className="text-sm text-muted-foreground">No send activity in the last 30 days.</p>;
  }
  const max = Math.max(1, ...series.map((d) => Math.max(d.sent, d.bounced)));
  const barWidth = Math.max(4, Math.floor(600 / series.length) - 2);
  const height = 120;
  return (
    <div>
      <svg width="100%" viewBox={`0 0 ${series.length * (barWidth + 2)} ${height + 20}`} className="overflow-visible">
        {series.map((d, i) => {
          const x = i * (barWidth + 2);
          const sentH = (d.sent / max) * height;
          const bouncedH = (d.bounced / max) * height;
          const half = Math.max(1, Math.floor(barWidth / 2));
          return (
            <g key={d.date}>
              <title>{`${d.date}: ${d.sent} sent, ${d.bounced} bounced`}</title>
              <rect x={x} y={height - sentH} width={half} height={sentH} fill="#2563eb" />
              <rect x={x + half} y={height - bouncedH} width={half} height={bouncedH} fill="#dc2626" />
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex items-center gap-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#2563eb]" /> sent</span>
        <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#dc2626]" /> bounced</span>
      </div>
    </div>
  );
}

export default function GrowCampaignReportPage() {
  const params = useParams<{ campaignId: string }>();
  const { data: report, isLoading, error } = useApi<GrowCampaignReport>(`/grow/reports/${params.campaignId}`);

  if (isLoading) {
    return (
      <div className="p-4">
        <Skeleton className="mb-8 h-10 w-64 rounded-lg bg-muted" />
        <Skeleton className="h-64 w-full rounded-xl bg-muted" />
      </div>
    );
  }
  if (error || !report) {
    return (
      <div className="p-4">
        <PageHeader eyebrow="Grow" title="Report" />
        <Card className="p-6 text-sm text-muted-foreground">Couldn&apos;t load this campaign&apos;s report.</Card>
      </div>
    );
  }

  return (
    <div>
      <Link href="/grow/reports" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
        <ArrowLeft size={14} weight="bold" /> All reports
      </Link>
      <PageHeader eyebrow="Grow" title={report.name} subtitle={`Status: ${report.status}`} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <h3 className="mb-4 font-display text-sm font-bold uppercase tracking-wide text-muted-foreground">Contacts</h3>
          <div className="grid grid-cols-3 gap-4">
            <Stat label="Total" value={report.contacts.total.toLocaleString()} />
            <Stat label="Verified" value={report.contacts.verified.toLocaleString()} />
            <Stat label="Unverified" value={report.contacts.unverified.toLocaleString()} />
            <Stat label="Held (risky)" value={report.contacts.held.toLocaleString()} />
            <Stat label="Suppressed" value={report.contacts.suppressed.toLocaleString()} />
          </div>
        </Card>

        <Card className="p-5">
          <h3 className="mb-4 font-display text-sm font-bold uppercase tracking-wide text-muted-foreground">Sending</h3>
          <div className="grid grid-cols-3 gap-4">
            <Stat label="Sent" value={report.sending.sent.toLocaleString()} />
            <Stat label="Delivered" value="not tracked" />
            <Stat label="Bounced (hard)" value={report.sending.bouncedHard.toLocaleString()} />
            <Stat label="Bounced (soft)" value={report.sending.bouncedSoft.toLocaleString()} />
            <Stat label="Replied" value={report.sending.replied.toLocaleString()} />
            <Stat label="Unsubscribed" value={report.sending.unsubscribed.toLocaleString()} />
            <Stat label="Remaining" value={report.sending.remaining.toLocaleString()} />
          </div>
        </Card>

        <Card className="p-5">
          <h3 className="mb-4 font-display text-sm font-bold uppercase tracking-wide text-muted-foreground">Pace</h3>
          <div className="grid grid-cols-2 gap-4">
            <Stat label="Daily limit" value={`${report.dailyLimit}/day`} />
            <Stat label="Estimated finish" value={report.estimatedFinishDate ?? 'n/a'} />
          </div>
        </Card>

        <Card className="p-5">
          <h3 className="mb-4 font-display text-sm font-bold uppercase tracking-wide text-muted-foreground">Why it&apos;s paused or slow</h3>
          <ul className="list-inside list-disc space-y-1 text-sm text-foreground">
            {report.whyPausedOrSlow.map((reason, i) => <li key={i}>{reason}</li>)}
          </ul>
        </Card>

        <Card className="p-5 lg:col-span-2">
          <h3 className="mb-4 font-display text-sm font-bold uppercase tracking-wide text-muted-foreground">Mailbox health</h3>
          <div className="space-y-4">
            {report.mailboxHealth.map((mb) => (
              <Bar
                key={mb.address}
                label={mb.address}
                valueText={mb.bounceRatePct === null ? 'not enough data yet' : `${mb.bounceRatePct}% (limit ${mb.safeLimitPct}%)`}
                percent={mb.bounceRatePct === null ? 0 : (mb.bounceRatePct / mb.safeLimitPct) * 100}
                tone={mb.bounceRatePct !== null && mb.bounceRatePct >= mb.safeLimitPct ? 'destructive' : 'success'}
                sub={`${mb.currentCap}/${mb.steadyCap} daily cap · ${mb.stepsDown > 0 ? `${mb.stepsDown} step(s) down from warmup` : 'fully warmed up'}`}
              />
            ))}
          </div>
        </Card>

        <Card className="p-5 lg:col-span-2">
          <h3 className="mb-4 font-display text-sm font-bold uppercase tracking-wide text-muted-foreground">
            Sends &amp; bounces per day (last 30 days)
          </h3>
          <DailyChart series={report.dailySeries} />
        </Card>
      </div>
    </div>
  );
}
