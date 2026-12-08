'use client';

import Link from 'next/link';
import { ChartBar, EnvelopeSimple, PaperPlaneTilt, WarningCircle, ChatCircle, UserMinus } from '@phosphor-icons/react';
import { useApi, useRole, atLeast } from '@/lib/useApi';
import { API_BASE } from '@/lib/config';
import type { GrowOrgSummary } from '@/lib/types';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { PageHeader, Stagger, StaggerItem } from '@/components/Primitives';
import { toneSoft } from '@/components/ui/tone';

function Metric({ label, value, icon: Icon }: { label: string; value: string; icon: typeof ChartBar }) {
  return (
    <StaggerItem>
      <Card className="p-5">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
          <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${toneSoft.primary}`}>
            <Icon size={16} weight="duotone" />
          </div>
        </div>
        <div className="font-mono text-3xl font-semibold tabular-nums tracking-tight">{value}</div>
      </Card>
    </StaggerItem>
  );
}

const STATUS_TONE: Record<string, string> = {
  running: 'bg-green-100 text-green-800',
  paused: 'bg-amber-100 text-amber-800',
  draft: 'bg-muted text-muted-foreground',
  stopped: 'bg-red-100 text-red-800',
  done: 'bg-blue-100 text-blue-800',
  archived: 'bg-muted text-muted-foreground',
};

export default function GrowReportsPage() {
  const role = useRole();
  const canDownload = atLeast(role, 'admin');
  const { data: summary, isLoading, error } = useApi<GrowOrgSummary>('/grow/reports');

  if (isLoading) {
    return (
      <div className="p-4">
        <Skeleton className="mb-8 h-10 w-64 rounded-lg bg-muted" />
        <Skeleton className="h-40 w-full rounded-xl bg-muted" />
      </div>
    );
  }
  if (error || !summary) {
    return (
      <div className="p-4">
        <PageHeader eyebrow="Grow" title="Reports" />
        <Card className="p-6 text-sm text-muted-foreground">Couldn&apos;t load the report. Try reloading the page.</Card>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="Grow"
        title="Reports"
        subtitle={`${summary.orgName} — generated ${new Date(summary.generatedAt).toLocaleString()}`}
        actions={
          canDownload ? (
            <div className="flex items-center gap-2">
              <a
                href={`${API_BASE}/grow/reports/pdf`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm font-medium hover:bg-muted"
              >
                Download report (PDF)
              </a>
              <a
                href={`${API_BASE}/grow/reports/csv`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-sm font-medium hover:bg-muted"
              >
                Download CSV
              </a>
            </div>
          ) : undefined
        }
      />

      <Stagger className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Metric label="Campaigns" value={String(summary.totals.campaigns)} icon={ChartBar} />
        <Metric label="Total contacts" value={summary.totals.contacts.toLocaleString()} icon={EnvelopeSimple} />
        <Metric label="Sent" value={summary.totals.sent.toLocaleString()} icon={PaperPlaneTilt} />
        <Metric
          label="Bounced"
          value={(summary.totals.bouncedHard + summary.totals.bouncedSoft).toLocaleString()}
          icon={WarningCircle}
        />
        <Metric label="Replied" value={summary.totals.replied.toLocaleString()} icon={ChatCircle} />
        <Metric label="Unsubscribed" value={summary.totals.unsubscribed.toLocaleString()} icon={UserMinus} />
      </Stagger>

      <h2 className="mb-4 mt-10 font-display text-xl font-bold tracking-tight">Campaigns</h2>
      {summary.campaigns.length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">No campaigns yet.</Card>
      ) : (
        <Stagger className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {summary.campaigns.map((c) => (
            <StaggerItem key={c.id}>
              <Link href={`/grow/reports/${c.id}`}>
                <Card className="p-5 hover:bg-muted/40">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-display text-base font-bold tracking-tight">{c.name}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_TONE[c.status] ?? 'bg-muted'}`}>
                      {c.status}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-sm text-muted-foreground">
                    <div>
                      <div className="font-mono text-lg font-semibold text-foreground">{c.totalContacts.toLocaleString()}</div>
                      <div>total contacts</div>
                    </div>
                    <div>
                      <div className="font-mono text-lg font-semibold text-foreground">{c.remaining.toLocaleString()}</div>
                      <div>remaining</div>
                    </div>
                  </div>
                  <div className="mt-3 text-xs text-muted-foreground">
                    {c.dailyLimit}/day · finishes {c.estimatedFinishDate ?? 'n/a'}
                  </div>
                </Card>
              </Link>
            </StaggerItem>
          ))}
        </Stagger>
      )}
    </div>
  );
}
