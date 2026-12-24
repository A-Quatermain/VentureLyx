'use client';

import { AreaChart, Area, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import { useApi } from '@/lib/useApi';
import { formatMoney } from '@/lib/format';
import { PageHeader } from '@/components/Primitives';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import type { AdminMetrics } from '@/lib/types';

const pct = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 });

function StatTile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="p-6">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-2 font-mono text-2xl font-semibold tabular-nums">{value}</p>
      {sub && <p className="mt-1 text-xs text-muted-foreground">{sub}</p>}
    </Card>
  );
}

function DailyChart({ title, data }: { title: string; data: { day: string; count: number }[] }) {
  return (
    <Card className="p-6">
      <p className="mb-4 text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</p>
      {data.length === 0 ? (
        <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">No data in the last 30 days.</div>
      ) : (
        <div className="h-40">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data}>
              <defs>
                <linearGradient id={`fill-${title}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0} />
                </linearGradient>
              </defs>
              <XAxis dataKey="day" stroke="hsl(var(--muted-fg))" fontSize={11} tickLine={false} axisLine={false} minTickGap={24} />
              <Tooltip
                formatter={(value) => [value, 'Count']}
                contentStyle={{ background: 'hsl(var(--card))', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }}
                labelStyle={{ color: 'hsl(var(--fg))' }}
              />
              <Area type="monotone" dataKey="count" stroke="hsl(var(--primary))" strokeWidth={2} fill={`url(#fill-${title})`} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

export default function AdminMetricsPage() {
  const { data, isLoading } = useApi<AdminMetrics>('/admin/metrics');

  return (
    <div>
      <PageHeader
        eyebrow="Staff only"
        title="Founder metrics"
        subtitle="Platform-wide growth and revenue — per-org data is never shown, only aggregates."
      />

      {isLoading || !data ? (
        <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-28 w-full rounded-xl bg-muted" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
            <StatTile label="Active trials" value={String(data.active_trials)} />
            <StatTile label="Active orgs" value={String(data.active_orgs)} />
            <StatTile
              label="Monthly revenue"
              value={data.mrr.amount_cents != null ? formatMoney(data.mrr.amount_cents / 100) : '—'}
              sub={data.mrr.error ? `Stripe lookup failed: ${data.mrr.error.slice(0, 60)}` : `${data.mrr.active_subscribers} active subscribers`}
            />
            <StatTile
              label="Trial → paid"
              value={data.trial_to_paid.rate != null ? pct.format(data.trial_to_paid.rate) : '—'}
              sub={`${data.trial_to_paid.converted} of ${data.trial_to_paid.resolved} resolved trials`}
            />
            <StatTile
              label="Churn (this month)"
              value={data.churn.rate != null ? pct.format(data.churn.rate) : '—'}
              sub={`${data.churn.canceled_this_month} of ${data.churn.active_base} paying orgs`}
            />
          </div>

          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <DailyChart title="Signups (last 30 days)" data={data.signups_by_day} />
            <DailyChart title="Approval Inbox actions approved (last 30 days)" data={data.approval_actions_by_day} />
          </div>

          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <Card className="p-6">
              <p className="mb-4 text-xs font-medium uppercase tracking-wide text-muted-foreground">Module usage (active orgs)</p>
              {data.module_usage.length === 0 ? (
                <p className="text-sm text-muted-foreground">No data yet.</p>
              ) : (
                <div className="space-y-2">
                  {[...data.module_usage].sort((a, b) => b.org_count - a.org_count).map((m) => (
                    <div key={m.module} className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm">
                      <p className="font-medium">{m.module}</p>
                      <span className="font-mono tabular-nums text-muted-foreground">{m.org_count}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-6">
              <p className="mb-4 text-xs font-medium uppercase tracking-wide text-muted-foreground">Signups / trials / paid by source</p>
              {data.attribution.length === 0 ? (
                <p className="text-sm text-muted-foreground">No data yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                        <th className="pb-2 font-medium">Source</th>
                        <th className="pb-2 text-right font-medium">Signups</th>
                        <th className="pb-2 text-right font-medium">Trials</th>
                        <th className="pb-2 text-right font-medium">Paid</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.attribution.map((row) => (
                        <tr key={row.source} className="border-t border-border">
                          <td className="py-2">{row.source}</td>
                          <td className="py-2 text-right font-mono tabular-nums">{row.signups}</td>
                          <td className="py-2 text-right font-mono tabular-nums">{row.trials}</td>
                          <td className="py-2 text-right font-mono tabular-nums">{row.paid}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
