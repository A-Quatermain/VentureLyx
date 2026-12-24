'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { mutate } from 'swr';
import { Buildings, Compass, Kanban, Star } from '@phosphor-icons/react';
import { useApi } from '@/lib/useApi';
import { apiFetch } from '@/lib/api';
import type { AgencyOverviewRow } from '@/lib/types';
import { PageHeader } from '@/components/Primitives';
import { Card } from '@/components/ui/Card';
import { healthTone, toneSoft } from '@/components/ui/tone';

const AGENCY_KEY = '/agency/overview';

// Switching org then pushing to the target section — same two-step
// OrgSwitcher.tsx uses (POST /auth/org sets sessions.org_id server-side,
// then every SWR-cached org-scoped query must revalidate), just followed
// by a route change instead of a refresh in place.
async function goTo(router: ReturnType<typeof useRouter>, orgId: string, href: string) {
  await apiFetch('/auth/org', { method: 'POST', body: JSON.stringify({ orgId }) });
  await mutate(() => true);
  router.push(href);
}

export default function AgencyPage() {
  const { data, isLoading } = useApi<AgencyOverviewRow[]>(AGENCY_KEY);
  const router = useRouter();
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);

  async function onJump(orgId: string, href: string) {
    setSwitchingTo(orgId);
    // No `finally` reset: the page is navigating away, and resetting this
    // after the push would briefly un-dim the card during the transition.
    await goTo(router, orgId, href);
  }

  return (
    <div className="p-4">
      <PageHeader
        eyebrow="Portfolio"
        title="Your businesses"
        subtitle="What needs attention across every business you belong to, without switching into each one first."
      />
      {isLoading ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {[0, 1, 2].map((i) => <Card key={i} className="h-40 animate-pulse p-5" />)}
        </div>
      ) : !data || data.length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">No businesses found for your account.</Card>
      ) : data.length === 1 ? (
        <Card className="p-6 text-sm text-muted-foreground">
          You belong to just one business today — this view is built for comparing several at a glance, so there's
          nothing extra to show yet. It'll fill in as soon as you're added to another.
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {data.map((org) => (
            <OrgCard key={org.id} org={org} busy={switchingTo === org.id} onJump={onJump} />
          ))}
        </div>
      )}
    </div>
  );
}

function OrgCard({
  org, busy, onJump,
}: {
  org: AgencyOverviewRow;
  busy: boolean;
  onJump: (orgId: string, href: string) => void;
}) {
  const tone = org.health == null ? 'muted' : healthTone(org.health);

  return (
    <Card className={`flex flex-col gap-4 p-5 ${busy ? 'opacity-60' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <Buildings size={18} weight="duotone" className="shrink-0 text-muted-foreground" />
          <div>
            <p className="text-sm font-semibold">{org.name}</p>
            <p className="text-xs text-muted-foreground">
              {org.role} · {org.siteCount} site{org.siteCount === 1 ? '' : 's'}
            </p>
          </div>
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-xs ${toneSoft[tone]}`} data-numeric>
          {org.health ?? '—'}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <AttentionTile
          icon={Compass}
          label="Approvals"
          count={org.pendingApprovals}
          onClick={() => onJump(org.id, '/build')}
          disabled={busy}
        />
        <AttentionTile
          icon={Kanban}
          label="New leads"
          count={org.newLeads}
          onClick={() => onJump(org.id, '/operate/leads')}
          disabled={busy}
        />
        <AttentionTile
          icon={Star}
          label="Reviews"
          count={org.reviewsAwaitingReply}
          onClick={() => onJump(org.id, '/reviews')}
          disabled={busy}
        />
      </div>
    </Card>
  );
}

function AttentionTile({
  icon: Icon, label, count, onClick, disabled,
}: {
  icon: typeof Buildings;
  label: string;
  count: number | null;
  onClick: () => void;
  disabled: boolean;
}) {
  const needsAttention = !!count && count > 0;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || count === null}
      className={`flex flex-col items-center gap-1 rounded-lg border px-2 py-3 text-center transition-colors disabled:cursor-default ${
        needsAttention
          ? 'border-warning/30 bg-warning/5 hover:bg-warning/10'
          : 'border-border bg-background hover:bg-muted disabled:hover:bg-background'
      }`}
    >
      <Icon size={16} weight="duotone" className={needsAttention ? 'text-warning' : 'text-muted-foreground'} />
      <span className={`font-mono text-sm font-semibold ${needsAttention ? 'text-warning' : 'text-foreground'}`} data-numeric>
        {count ?? '—'}
      </span>
      <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</span>
    </button>
  );
}
