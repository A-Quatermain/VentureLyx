'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { mutate } from 'swr';
import {
  Buildings, EnvelopeSimple, Star, CalendarCheck, UsersThree, Bell, MagnifyingGlass,
  CheckCircle, CircleDashed, ArrowRight,
} from '@phosphor-icons/react';
import { useApi, useRole, atLeast } from '@/lib/useApi';
import { apiFetch } from '@/lib/api';
import type { SetupProgress, SetupStepKey, SeoSite } from '@/lib/types';
import { Card } from '@/components/ui/Card';

const PROGRESS_KEY = '/setup/progress';

interface StepMeta {
  key: SetupStepKey;
  label: string;
  reason: string;
  icon: typeof Buildings;
  cta: string;
  href: (primarySiteId: string | null) => string;
}

const STEP_META: StepMeta[] = [
  {
    key: 'company_profile',
    label: 'Complete your company profile',
    reason: 'Company memory keeps every AI-written reply, proposal, and auto-reply grounded in your real business.',
    icon: Buildings,
    cta: 'Fill it in',
    href: () => '/settings/company-memory',
  },
  {
    key: 'lead_capture',
    label: 'Add a lead form or connect a website',
    reason: 'A hosted lead form or a connected site is how new leads start reaching you automatically.',
    icon: EnvelopeSimple,
    cta: 'Add a form',
    href: () => '/operate/forms',
  },
  {
    key: 'google_review',
    label: 'Add a Google review link',
    reason: 'This is the link customers are sent whenever you ask them for a review.',
    icon: Star,
    cta: 'Add link',
    href: () => '/settings#reviews',
  },
  {
    key: 'booking_page',
    label: 'Set up your booking page',
    reason: 'Add at least one appointment type so customers (and your team) can actually book time with you.',
    icon: CalendarCheck,
    cta: 'Set up booking',
    href: () => '/operate/appointments/settings',
  },
  {
    key: 'invite_teammate',
    label: 'Invite a teammate',
    reason: 'Bring in whoever else should see leads, jobs, or the Approval Inbox.',
    icon: UsersThree,
    cta: 'Invite',
    href: () => '/settings/team',
  },
  {
    key: 'lead_alerts',
    label: 'Turn on instant lead alerts',
    reason: 'Get emailed the moment a new lead comes in — speed is what turns a lead into a customer.',
    icon: Bell,
    cta: 'Review',
    href: () => '/settings#lead-response',
  },
  {
    key: 'growth_scan',
    label: 'Run a Growth Scan on your own site',
    reason: 'See what Venturelyx finds on your own website before you show anyone else.',
    icon: MagnifyingGlass,
    cta: 'Run a scan',
    href: (siteId) => (siteId ? `/scaleseo/${siteId}` : '/scaleseo'),
  },
];

// Pinned to Command Center until every step is done, then dismissible — a
// new org with nothing set up yet should never land on a dashboard that
// just looks empty or broken. Progress is read live from /setup/progress
// (every step is derived from real data except lead_alerts, a genuine
// setting — see api/src/routes/setup.ts), so this always reflects the
// org's actual state, not a one-time snapshot.
export function SetupChecklist() {
  const router = useRouter();
  const role = useRole();
  const canDismiss = atLeast(role, 'manager');
  const { data: progress } = useApi<SetupProgress>(PROGRESS_KEY);
  const { data: sites } = useApi<SeoSite[]>('/seo/sites');
  const [dismissing, setDismissing] = useState(false);

  if (!progress || progress.dismissed) return null;

  const primarySite = sites?.find((s) => s.is_primary) ?? sites?.[0] ?? null;
  const complete = progress.done === progress.total;

  async function onDismiss() {
    setDismissing(true);
    try {
      await apiFetch('/setup/dismiss', { method: 'POST' });
      await mutate(PROGRESS_KEY);
    } finally {
      setDismissing(false);
    }
  }

  function onStepClick(step: StepMeta) {
    router.push(step.href(primarySite?.id ?? null));
  }

  return (
    <Card className="mb-4 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
        <div>
          <p className="text-sm font-semibold">{complete ? 'You’re all set up' : 'Get set up'}</p>
          <p className="text-xs text-muted-foreground">
            {progress.done} of {progress.total} done
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="h-2 w-28 overflow-hidden rounded-full bg-muted sm:w-40">
            <div
              className="h-full rounded-full bg-primary transition-all duration-500"
              style={{ width: `${(progress.done / progress.total) * 100}%` }}
            />
          </div>
          {complete && canDismiss && (
            <button
              onClick={onDismiss}
              disabled={dismissing}
              className="shrink-0 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              {dismissing ? 'Dismissing…' : 'Dismiss'}
            </button>
          )}
        </div>
      </div>
      <ul className="divide-y divide-border">
        {STEP_META.map((step) => {
          const s = progress.steps.find((st) => st.key === step.key);
          const done = s?.done ?? false;
          return (
            <li key={step.key} className="flex items-center gap-3 px-6 py-3">
              {done ? (
                <CheckCircle size={20} weight="fill" className="shrink-0 text-success" />
              ) : (
                <CircleDashed size={20} className="shrink-0 text-muted-foreground/40" />
              )}
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                <step.icon size={16} weight="duotone" className="text-primary" />
              </div>
              <div className="min-w-0 flex-1">
                <p className={`text-sm font-medium ${done ? 'text-muted-foreground' : 'text-foreground'}`}>
                  {step.label}
                </p>
                <p className="text-xs text-muted-foreground">{step.reason}</p>
              </div>
              {!done && (
                <button
                  onClick={() => onStepClick(step)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-muted"
                >
                  {step.cta} <ArrowRight size={12} weight="bold" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
