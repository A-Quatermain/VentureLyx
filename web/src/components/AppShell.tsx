'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Gauge, Kanban, MagnifyingGlass, Compass, Package, TrendUp, Robot, Lock,
  Buildings, List, X, Star, Gear, Question, Warning,
} from '@phosphor-icons/react';
import type { Organization, BillingStatus } from '@/lib/types';
import { useApi } from '@/lib/useApi';
import { apiFetch, ApiError } from '@/lib/api';
import { OrgSwitcher } from '@/components/OrgSwitcher';
import { SignOutButton } from '@/components/SignOutButton';
import { ThemeToggle } from '@/components/ThemeToggle';
import { Button } from '@/components/ui/Button';

// Command Center, then all six lifecycle modules in order, then Reviews
// (real and functional, just not one of the official six) and Settings.
// Every entry is a real, clickable <Link> — an unbuilt module still routes
// somewhere (its own locked-module page explaining what it will do), never
// a dead end or a hidden nav item.
const NAV_TOP = [{ href: '/home', label: 'Command Center', icon: Gauge }] as const;

// moduleKey matches organizations.modules' own keys (001_platform_core.sql;
// see api/src/lib/moduleAccess.ts). Build is real now (docs/specs/
// build-module.md) — beta, off by default, toggled on per org the same
// way any other module is; an org without it sees "Off", not "Soon".
// Source has no moduleKey — it isn't built at all yet.
const MODULES = [
  { href: '/build', label: 'Build', icon: Compass, moduleKey: 'build' },
  { href: '/source', label: 'Source', icon: Package, moduleKey: null },
  { href: '/operate', label: 'Operate', icon: Kanban, moduleKey: 'operate' },
  { href: '/scaleseo', label: 'ScaleSEO', icon: MagnifyingGlass, moduleKey: 'scaleseo' },
  { href: '/grow', label: 'Grow', icon: TrendUp, moduleKey: 'grow' },
  { href: '/ai-team', label: 'AI Team', icon: Robot, moduleKey: 'ai_team' },
] as const;

const NAV_BOTTOM = [
  { href: '/reviews', label: 'Reviews', icon: Star, moduleKey: 'reviews' as const },
  { href: '/settings', label: 'Settings', icon: Gear, moduleKey: null },
] as const;

// Longest-prefix match against the current path -> that module's help
// guide. Order matters only in that /source (LeadSource's actual route)
// isn't a prefix of anything else here, so a simple find() is enough.
const HELP_ROUTE_MAP: Array<{ prefix: string; slug: string }> = [
  { prefix: '/home', slug: 'modules/command-center' },
  { prefix: '/agency', slug: 'modules/agency' },
  { prefix: '/build', slug: 'modules/build' },
  { prefix: '/operate', slug: 'modules/operate' },
  { prefix: '/scaleseo', slug: 'modules/scaleseo' },
  { prefix: '/grow', slug: 'modules/grow' },
  { prefix: '/ai-team', slug: 'modules/ai-team' },
  { prefix: '/reviews', slug: 'modules/reviews' },
  { prefix: '/source', slug: 'modules/leadsource' },
  { prefix: '/settings', slug: 'modules/billing' },
];

function helpHrefFor(pathname: string): string {
  const match = HELP_ROUTE_MAP.find((r) => pathname.startsWith(r.prefix));
  return match ? `/help/${match.slug}` : '/help';
}

function NavLink({
  href,
  label,
  icon: Icon,
  active,
  lockLabel,
}: {
  href: string;
  label: string;
  icon: typeof Gauge;
  active: boolean;
  /** Undefined: not locked. Otherwise the badge text — "Soon" (not built) or "Off" (admin-disabled). */
  lockLabel?: string;
}) {
  return (
    <Link
      href={href}
      className={`mx-3 flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
        active
          ? 'bg-primary/10 text-primary'
          : lockLabel
            ? 'text-muted-foreground/70 hover:bg-muted hover:text-foreground'
            : 'text-muted-foreground hover:bg-muted hover:text-foreground'
      }`}
    >
      <Icon size={20} weight={active ? 'fill' : 'duotone'} className={active ? 'text-primary' : ''} />
      <span className="flex-1">{label}</span>
      {lockLabel && (
        <span className="flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
          <Lock size={10} weight="bold" /> {lockLabel}
        </span>
      )}
    </Link>
  );
}

function SidebarNav({
  pathname, orgModules, showAgency,
}: {
  pathname: string;
  orgModules: Record<string, boolean>;
  showAgency: boolean;
}) {
  // Missing key defaults to DISABLED now — only an explicit true unlocks
  // it. Same rule as api/src/lib/moduleAccess.ts's moduleGate and every
  // module layout.tsx, kept in sync by hand (no shared import path
  // between the two apps). ai_team isn't in MODULES/NAV_BOTTOM's own
  // moduleKey check here beyond its own nav entry — the dual ai_team +
  // host-module gate lives in ai-team/page.tsx, which is the one place
  // that actually renders per-assistant lock state.
  const isOff = (moduleKey: string | null) => moduleKey !== null && orgModules[moduleKey] !== true;

  return (
    <>
      <div className="flex h-16 items-center px-6">
        <div className="flex items-center gap-2">
          <img src="/brand/logo-mark.png" alt="" className="h-8 w-8" />
          <span className="font-display text-lg font-bold tracking-tight">Venturelyx</span>
        </div>
      </div>
      <nav className="flex-1 overflow-y-auto py-2">
        <div className="space-y-1">
          {NAV_TOP.map((item) => (
            <NavLink key={item.href} {...item} active={pathname === item.href} />
          ))}
          {showAgency && (
            <NavLink href="/agency" label="Portfolio" icon={Buildings} active={pathname === '/agency'} />
          )}
        </div>
        <p className="mb-1 mt-5 px-6 text-xs font-medium uppercase tracking-wide text-muted-foreground">Modules</p>
        <div className="space-y-1">
          {MODULES.map((m) => (
            <NavLink
              key={m.href}
              href={m.href}
              label={m.label}
              icon={m.icon}
              active={pathname.startsWith(m.href)}
              lockLabel={m.moduleKey === null ? 'Soon' : isOff(m.moduleKey) ? 'Off' : undefined}
            />
          ))}
        </div>
        <div className="mt-5 space-y-1 border-t border-border pt-3">
          {NAV_BOTTOM.map((item) => (
            <NavLink
              key={item.href}
              href={item.href}
              label={item.label}
              icon={item.icon}
              active={pathname === item.href}
              lockLabel={isOff(item.moduleKey) ? 'Off' : undefined}
            />
          ))}
        </div>
      </nav>
    </>
  );
}

// docs/specs/trial-plan.md: a failed first charge locks the org
// immediately — data kept 30 days, but nothing else in the app is usable
// until the card is fixed. Settings stays reachable (same split as the
// backend's own requireProvisioned, which never gates routes/settings.ts)
// so the owner can actually get to the "Manage billing" button there;
// everywhere else gets this takeover instead of the normal page.
function LockedScreen() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function openPortal() {
    setBusy(true);
    setError(null);
    try {
      const { url } = await apiFetch<{ url: string }>('/billing/portal', { method: 'POST', body: JSON.stringify({}) });
      window.location.href = url;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reach billing.');
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background p-6 text-center">
      <Warning size={40} weight="duotone" className="text-destructive" />
      <h1 className="mt-4 font-display text-xl font-bold tracking-tight">Your trial's first payment didn't go through</h1>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">
        Update your card to pick up right where you left off — your data is safe and waiting.
      </p>
      <Button onClick={openPortal} disabled={busy} className="mt-6">
        {busy ? 'Opening billing…' : 'Update payment method'}
      </Button>
      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
      <Link href="/settings" className="mt-4 text-sm font-medium text-primary hover:underline">
        Or go to Settings →
      </Link>
    </div>
  );
}

function TrialBanner({ daysLeft }: { daysLeft: number }) {
  return (
    <Link
      href="/settings"
      className="hidden items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-medium text-primary hover:bg-primary/20 sm:flex"
    >
      {daysLeft === 0 ? 'Last day of your trial' : `${daysLeft} day${daysLeft === 1 ? '' : 's'} left in trial`}
    </Link>
  );
}

export function AppShell({
  organizations,
  currentOrgId,
  orgName,
  orgModules,
  children,
}: {
  organizations: Organization[];
  currentOrgId: string | null | undefined;
  orgName: string | null;
  orgModules: Record<string, boolean>;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { data: billing } = useApi<BillingStatus>('/billing/status');

  if (billing?.locked && !pathname.startsWith('/settings')) {
    return <LockedScreen />;
  }

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      {/* Desktop sidebar — no responsive treatment in the reference itself,
          so below `dt` this collapses behind the hamburger drawer instead
          of disappearing outright. */}
      <aside className="fixed z-20 hidden h-screen w-64 shrink-0 flex-col border-r border-border bg-surface dt:flex">
        <SidebarNav pathname={pathname} orgModules={orgModules} showAgency={organizations.length > 1} />
      </aside>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-30 dt:hidden">
          <div className="absolute inset-0 bg-foreground/40" onClick={() => setDrawerOpen(false)} />
          <aside className="relative flex h-full w-64 flex-col bg-surface shadow-xl">
            <SidebarNav pathname={pathname} orgModules={orgModules} showAgency={organizations.length > 1} />
          </aside>
        </div>
      )}

      <div className="flex min-h-screen flex-1 flex-col dt:ml-64">
        <header className="sticky top-0 z-10 flex h-16 items-center justify-between border-b border-border bg-surface px-4 shadow-sm dt:px-8">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setDrawerOpen((v) => !v)}
              aria-label="Toggle navigation"
              className="grid h-9 w-9 place-items-center rounded-lg border border-border text-muted-foreground dt:hidden"
            >
              {drawerOpen ? <X size={16} weight="bold" /> : <List size={16} weight="bold" />}
            </button>
            <Buildings size={18} weight="duotone" className="hidden text-muted-foreground sm:block" />
            <span className="hidden font-display font-semibold tracking-tight sm:inline">{orgName ?? 'Your Business'}</span>
            <OrgSwitcher organizations={organizations} currentOrgId={currentOrgId} />
          </div>
          <div className="flex items-center gap-2">
            {billing?.trialDaysLeft != null && <TrialBanner daysLeft={billing.trialDaysLeft} />}
            <Link
              href={helpHrefFor(pathname)}
              aria-label="Help"
              title="Help"
              className="grid h-9 w-9 place-items-center rounded-lg border border-border text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Question size={16} weight="bold" />
            </Link>
            <ThemeToggle />
            <SignOutButton />
          </div>
        </header>
        <main className="w-full max-w-[1500px] flex-1 p-4 dt:p-8">{children}</main>
      </div>
    </div>
  );
}
