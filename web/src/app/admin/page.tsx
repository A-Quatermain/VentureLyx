'use client';

import Link from 'next/link';
import { Users, Buildings, ListChecks, Warning, CheckCircle } from '@phosphor-icons/react';
import { useApi } from '@/lib/useApi';
import { PageHeader } from '@/components/Primitives';
import { Card } from '@/components/ui/Card';
import type { AdminSummary, CronHealthResponse, UptimeResponse } from '@/lib/types';

const DISK_WARN_PERCENT = 80;

const TILES = [
  { key: 'userCount', label: 'Users', icon: Users, href: '/admin/users' },
  { key: 'orgCount', label: 'Organizations', icon: Buildings, href: '/admin/organizations' },
  { key: 'waitlistNewCount', label: 'New waitlist signups', icon: ListChecks, href: '/admin/waitlist' },
] as const;

const JOB_LABEL: Record<string, string> = {
  leadsource_due: 'LeadSource daily ingest',
  leadsource_quarterly_due: 'LeadSource quarterly backfill',
  sweep_locked_orgs: 'Locked-org retention sweep',
  disk_check: 'Disk usage check (daily)',
  purge_deleted_orgs: 'Deleted-org purge sweep (daily)',
  postgres_backup: 'Postgres backup (nightly)',
  backup_restore_test: 'Backup restore test (weekly)',
};

function timeAgo(iso: string | null): string {
  if (!iso) return 'never';
  const ms = Date.now() - new Date(iso).getTime();
  const hours = ms / 3_600_000;
  if (hours < 1) return `${Math.round(ms / 60_000)}m ago`;
  if (hours < 48) return `${Math.round(hours)}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function CronHealthCard() {
  const { data, isLoading } = useApi<CronHealthResponse>('/admin/cron-health');
  const diskHigh = (data?.diskUsagePercent ?? 0) > DISK_WARN_PERCENT;
  const anyStale = diskHigh || data?.jobs.some((e) => e.is_stale || e.last_error);

  return (
    <Card className="p-6">
      <div className="mb-3 flex items-center gap-2">
        {anyStale ? <Warning size={20} weight="fill" className="text-destructive" /> : <CheckCircle size={20} weight="fill" className="text-success" />}
        <p className="font-display text-lg font-bold tracking-tight">Cron health</p>
      </div>
      {isLoading || !data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm">
            <p className="font-medium">Disk usage</p>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${diskHigh ? 'bg-destructive/10 text-destructive' : 'bg-success/10 text-success'}`}>
              {data.diskUsagePercent}% {diskHigh ? `(above ${DISK_WARN_PERCENT}%)` : ''}
            </span>
          </div>
          {data.jobs.map((e) => (
            <div key={e.job_name} className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm">
              <div>
                <p className="font-medium">{JOB_LABEL[e.job_name] ?? e.job_name}</p>
                <p className="text-xs text-muted-foreground">
                  last attempt {timeAgo(e.last_attempt_at)} · last success {timeAgo(e.last_success_at)}
                  {e.last_error && <span className="text-destructive"> · {e.last_error.slice(0, 80)}</span>}
                  {!e.last_error && e.last_detail && <span> · {e.last_detail.slice(0, 120)}</span>}
                </p>
              </div>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${e.is_stale || e.last_error ? 'bg-destructive/10 text-destructive' : 'bg-success/10 text-success'}`}>
                {e.is_stale ? 'Overdue' : e.last_error ? 'Last run failed' : 'Healthy'}
              </span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function UptimeCard() {
  const { data, isLoading } = useApi<UptimeResponse>('/admin/uptime', { refreshInterval: 60_000 });
  const anyDown = data?.targets.some((t) => t.current && !t.current.up) ?? false;

  return (
    <Card className="p-6">
      <div className="mb-3 flex items-center gap-2">
        {anyDown ? <Warning size={20} weight="fill" className="text-destructive" /> : <CheckCircle size={20} weight="fill" className="text-success" />}
        <p className="font-display text-lg font-bold tracking-tight">Uptime</p>
      </div>
      {isLoading || !data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : data.targets.length === 0 ? (
        <p className="text-sm text-muted-foreground">No checks recorded yet.</p>
      ) : (
        <div className="space-y-2">
          {data.targets.map((t) => {
            const down = t.current && !t.current.up;
            const recentlyDown = t.history.filter((h) => !h.up).length;
            return (
              <div key={t.target} className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm">
                <div>
                  <p className="font-medium">{t.target}</p>
                  <p className="text-xs text-muted-foreground">
                    last checked {timeAgo(t.current?.checked_at ?? null)}
                    {t.current?.response_ms != null && ` · ${t.current.response_ms}ms`}
                    {down && t.current?.error && <span className="text-destructive"> · {t.current.error}</span>}
                    {recentlyDown > 0 && <span> · {recentlyDown} failed check(s) in the last 24h</span>}
                  </p>
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${down ? 'bg-destructive/10 text-destructive' : 'bg-success/10 text-success'}`}>
                  {down ? 'Down' : 'Up'}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

export default function AdminDashboardPage() {
  const { data, isLoading } = useApi<AdminSummary>('/admin/summary');

  return (
    <div>
      <PageHeader eyebrow="Staff only" title="Admin" subtitle="Platform-wide view — every visit here is logged to audit_log." />
      <div className="grid gap-4 sm:grid-cols-3">
        {TILES.map((t) => (
          <Link key={t.key} href={t.href}>
            <Card className="p-6 transition-shadow hover:shadow-md">
              <t.icon size={24} weight="duotone" className="text-primary" />
              <div className="mt-4 font-mono text-3xl font-semibold tabular-nums">
                {isLoading || !data ? '—' : data[t.key]}
              </div>
              <div className="mt-1 text-sm text-muted-foreground">{t.label}</div>
            </Card>
          </Link>
        ))}
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <CronHealthCard />
        <UptimeCard />
      </div>
    </div>
  );
}
