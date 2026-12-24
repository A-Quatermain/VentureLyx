'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { mutate } from 'swr';
import { Cpu, Key, ChartBar, CaretDown, MapPin, MagnifyingGlass, TrendUp, UploadSimple, ArrowRight, UsersThree, ShieldCheck, Star, Database, Bell } from '@phosphor-icons/react';
import { useApi, useRole, atLeast } from '@/lib/useApi';
import { apiFetch, ApiError } from '@/lib/api';
import { API_BASE } from '@/lib/config';
import type {
  OrgProfile, AISettingsResponse, AIProviderPreference, AIFeature, AIModelOverride, AIProvider,
  ServiceArea, GscStatus, GrowSenderProfile, BillingStatus, GrowAlternateChannelSettings, GrowMailbox,
  OperateIntakeKey, OperateIntakeKeyCreated, LeadSourceSettingsResponse, LeadSourceStateSettings,
  LeadSourceStateSupport, LeadSourceProviderKey, LeadSourceNationwideProvider, LeadResponseSettings,
  EmailVerifyProviderKey, EmailVerifyOverview, EmailVerifyProviderKind,
  MetaCapiIntegration, ReviewSettings, PushPreferences,
} from '@/lib/types';
import type { MeResponse } from '@/lib/types';
import { PageHeader } from '@/components/Primitives';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { BusinessProfileForm, type BusinessProfileValues } from '@/components/BusinessProfileForm';
import { RenameOrgConfirmDialog } from '@/components/RenameOrgConfirmDialog';
import { AddBusinessDrawer } from '@/components/AddBusinessDrawer';
import { ServiceAreaForm, BLANK_CITY, realCities, type ServiceAreaValues } from '@/components/ServiceAreaForm';
import {
  GrowSenderProfileForm, realProductUrls, type GrowSenderProfileValues,
} from '@/components/GrowSenderProfileForm';
import { enablePush, disablePush, pushSupported } from '@/lib/push';

const ORG_KEY = '/orgs/current';
const AI_SETTINGS_KEY = '/settings/ai';

const FEATURE_LABEL: Record<AIFeature, string> = {
  seo_recommendations: 'SEO recommendations',
  page_generation: 'Page generation',
  review_response: 'Review responses',
  next_best_action: 'Next best action',
  metric_explanation: 'Metric explanations',
  business_blueprint: 'Business blueprint',
  sequence_writing: 'Grow sequence writing',
  ai_visibility_check: 'AI visibility checks',
  reply_classification: 'Grow reply classification',
  followup_assistant: 'Operate follow-up drafting',
  seo_issue_fix: 'ScaleSEO issue fixes',
  competitor_critique: 'ScaleSEO competitor critique',
};

export default function SettingsPage() {
  const role = useRole();
  const canEdit = atLeast(role, 'admin');
  const { data: org } = useApi<OrgProfile>(ORG_KEY);

  return (
    <div className="p-4">
      <PageHeader
        eyebrow="Configuration"
        title="Settings"
        subtitle="Manage your business profile and how AI works across Venturelyx."
      />
      <div className="flex max-w-3xl flex-col gap-6">
        <YourBusinessesCard />
        <BillingCard canEdit={canEdit} />
        <BusinessCard canEdit={canEdit} />
        <TeamLinkCard />
        <SecurityLinkCard />
        <DataLinkCard />
        <CompanyMemoryLinkCard />
        <ImportDataCard />
        <ServiceAreaCard canEdit={canEdit} />
        <GrowSenderProfileCard canEdit={canEdit} />
        <AlternateChannelSettingsCard canEdit={canEdit} />
        <LeadSourceSettingsCard canEdit={canEdit} />
        <LeadSourceProviderKeyCard />
        <LeadSourceNationwideProviderCard />
        <EmailVerifyProvidersCard />
        <OperateIntakeKeysCard canEdit={canEdit} />
        <LeadResponseSettingsCard canEdit={canEdit} orgName={org?.name ?? 'your business'} />
        <PushNotificationsCard />
        <ReviewsSettingsCard canEdit={canEdit} />
        <GscCard canEdit={canEdit} />
        <MetaCapiCard canEdit={canEdit} />
        <AICard canEdit={canEdit} />
      </div>
    </div>
  );
}

// Settings isn't where a business gets created (that's the org switcher's
// "+ Add a business" row, which opens the same drawer this links to) — this
// is just a reasonable place to see how many you have. Each one is a
// separate org and, eventually, its own line on the bill.
function YourBusinessesCard() {
  const { data: me } = useApi<MeResponse>('/auth/me');
  const [adding, setAdding] = useState(false);
  const count = me?.organizations?.length ?? 0;

  return (
    <Card className="flex items-center justify-between gap-4 p-6">
      <div>
        <p className="font-display text-lg font-bold tracking-tight">Your businesses</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {me ? `${count} business${count === 1 ? '' : 'es'} on this account.` : 'Loading…'}
        </p>
      </div>
      <Button variant="ghost" onClick={() => setAdding(true)}>
        Add another business
      </Button>
      <AddBusinessDrawer open={adding} onOpenChange={setAdding} />
    </Card>
  );
}

const BILLING_KEY = '/billing/status';

// Human label per lookup_key family — purely cosmetic, never used to
// compute price or entitlement (that's lib/billingEntitlements.ts's job,
// server-side).
const PLAN_LABEL: Record<string, string> = {
  platform: 'Platform',
  growth_partner: 'Growth Partner',
  launch_growth: 'Launch & Growth',
  founding: 'Founding Business',
};

function planLabel(lookupKeys: string[]): string {
  const names = [...new Set(lookupKeys.map((k) => PLAN_LABEL[k.replace(/_(monthly|annual)$/, '')] ?? k))];
  return names.join(' + ') || 'Unknown plan';
}

const STATUS_TONE: Record<string, string> = {
  active: 'bg-success/10 text-success',
  trialing: 'bg-success/10 text-success',
  past_due: 'bg-warning/10 text-warning',
  canceled: 'bg-muted text-muted-foreground',
  unpaid: 'bg-destructive/10 text-destructive',
};

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function BillingCard({ canEdit }: { canEdit: boolean }) {
  const { data, isLoading } = useApi<BillingStatus>(BILLING_KEY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function goTo(path: string, body: unknown) {
    setBusy(true);
    setError(null);
    try {
      const { url } = await apiFetch<{ url: string }>(path, { method: 'POST', body: JSON.stringify(body) });
      window.location.href = url;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reach billing.');
      setBusy(false);
    }
  }

  const sub = data?.subscription ?? null;

  return (
    <Card id="billing" className="scroll-mt-20 p-6">
      <div className="mb-1 flex items-center gap-2">
        <Key size={18} className="text-primary" />
        <p className="font-display text-lg font-bold tracking-tight">Billing</p>
      </div>
      {isLoading ? (
        <p className="mt-3 text-sm text-muted-foreground">Loading…</p>
      ) : !sub ? (
        <div className="mt-3">
          <p className="text-sm text-muted-foreground">No active subscription yet.</p>
          {canEdit && (
            <>
              <Button className="mt-3" onClick={() => goTo('/billing/checkout', { lookupKeys: ['platform_monthly'] })} disabled={busy}>
                {busy ? 'Starting checkout…' : 'Subscribe — Platform ($129/mo)'}
              </Button>
              <p className="mt-2 text-xs text-muted-foreground">
                Looking for Growth Partner, Launch &amp; Growth, or the Founding Business rate? Those are set up with
                your Venturelyx contact, not self-service here.
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="mt-3 flex items-center justify-between gap-4 rounded-lg border border-border p-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium">{planLabel(sub.price_lookup_keys)}</p>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${STATUS_TONE[sub.status] ?? 'bg-muted text-muted-foreground'}`}>
                {sub.status.replace(/_/g, ' ')}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {sub.status === 'past_due'
                ? 'Your last payment failed — update your card to keep your modules unlocked.'
                : sub.cancel_at
                  ? `Cancels ${formatDate(sub.cancel_at)}`
                  : `Renews ${formatDate(sub.current_period_end)}`}
            </p>
          </div>
          {canEdit && (
            <Button variant="ghost" className="shrink-0" onClick={() => goTo('/billing/portal', {})} disabled={busy}>
              Manage billing
            </Button>
          )}
        </div>
      )}
      {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
    </Card>
  );
}

function ImportDataCard() {
  return (
    <Card className="p-6">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
            <UploadSimple size={18} weight="duotone" className="text-primary" />
          </div>
          <div>
            <p className="font-display text-lg font-bold tracking-tight">Import your data</p>
            <p className="text-sm text-muted-foreground">Bring in customers, invoices, and open jobs from a spreadsheet.</p>
          </div>
        </div>
        <Link href="/operate/import" className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-primary hover:underline">
          Open <ArrowRight size={13} weight="bold" />
        </Link>
      </div>
    </Card>
  );
}

function TeamLinkCard() {
  return (
    <Card className="flex items-center justify-between gap-4 p-6">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
          <UsersThree size={18} weight="duotone" className="text-primary" />
        </div>
        <div>
          <p className="font-display text-lg font-bold tracking-tight">Team</p>
          <p className="text-sm text-muted-foreground">Invite teammates, set roles, and manage who has access.</p>
        </div>
      </div>
      <Link href="/settings/team" className="flex items-center gap-1 whitespace-nowrap text-sm font-medium text-primary hover:underline">
        Open <ArrowRight size={13} weight="bold" />
      </Link>
    </Card>
  );
}

function SecurityLinkCard() {
  return (
    <Card className="flex items-center justify-between gap-4 p-6">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
          <ShieldCheck size={18} weight="duotone" className="text-primary" />
        </div>
        <div>
          <p className="font-display text-lg font-bold tracking-tight">Security</p>
          <p className="text-sm text-muted-foreground">Password and two-factor authentication for your own login.</p>
        </div>
      </div>
      <Link href="/settings/security" className="flex items-center gap-1 whitespace-nowrap text-sm font-medium text-primary hover:underline">
        Open <ArrowRight size={13} weight="bold" />
      </Link>
    </Card>
  );
}

function DataLinkCard() {
  return (
    <Card className="flex items-center justify-between gap-4 p-6">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
          <Database size={18} weight="duotone" className="text-primary" />
        </div>
        <div>
          <p className="font-display text-lg font-bold tracking-tight">Data</p>
          <p className="text-sm text-muted-foreground">Export everything in your account, or delete this organization.</p>
        </div>
      </div>
      <Link href="/settings/data" className="flex items-center gap-1 whitespace-nowrap text-sm font-medium text-primary hover:underline">
        Open <ArrowRight size={13} weight="bold" />
      </Link>
    </Card>
  );
}

function CompanyMemoryLinkCard() {
  return (
    <Card className="flex items-center justify-between gap-4 p-6">
      <div>
        <p className="font-display text-lg font-bold tracking-tight">Company memory</p>
        <p className="mt-1 text-sm text-muted-foreground">
          What every AI assistant across the product knows about this business — ideal customers, voice and
          tone, pricing, hours, and more.
        </p>
      </div>
      <Link
        href="/settings/company-memory"
        className="flex items-center gap-1 whitespace-nowrap text-sm font-medium text-primary hover:underline"
      >
        Open <ArrowRight size={13} weight="bold" />
      </Link>
    </Card>
  );
}

function BusinessCard({ canEdit }: { canEdit: boolean }) {
  const { data: org, isLoading } = useApi<OrgProfile>(ORG_KEY);
  const [profile, setProfile] = useState<BusinessProfileValues | null>(null);
  const [legalName, setLegalName] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRename, setConfirmRename] = useState(false);

  useEffect(() => {
    if (org) {
      setProfile({
        name: org.name,
        website_url: org.website_url ?? '',
        vertical: org.vertical ?? '',
        service_area: org.service_area ?? '',
      });
      setLegalName(org.legal_name ?? '');
    }
  }, [org]);

  async function doSave() {
    if (!profile) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const result = await apiFetch<OrgProfile>(ORG_KEY, {
        method: 'PATCH',
        body: JSON.stringify({
          name: profile.name.trim(),
          legal_name: legalName.trim() || null,
          website_url: profile.website_url.trim() || null,
          vertical: profile.vertical.trim() || null,
          service_area: profile.service_area.trim() || null,
        }),
      });
      await Promise.all([mutate(ORG_KEY), mutate('/auth/me')]);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
      if (result.stripe_synced === false) {
        setNotice("Saved. Your Stripe billing profile name couldn't be updated right now — it'll sync next time you save.");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  function onSaveClick() {
    if (profile && org && profile.name.trim() !== org.name) {
      setConfirmRename(true);
    } else {
      void doSave();
    }
  }

  return (
    <Card id="business" className="scroll-mt-20 p-6">
      <p className="mb-4 font-display text-lg font-bold tracking-tight">Business profile</p>
      {isLoading || !profile ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <>
          <BusinessProfileForm values={profile} onChange={setProfile} />
          <label className="mt-4 flex flex-col gap-1 text-sm text-muted-foreground">
            Legal name
            <span className="text-xs text-muted-foreground/80">For invoices and policies — shown nowhere else.</span>
            <input
              value={legalName}
              onChange={(e) => setLegalName(e.target.value)}
              placeholder={profile.name}
              className="min-h-[42px] w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
            />
          </label>
          {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
          {notice && <p className="mt-3 text-sm text-muted-foreground">{notice}</p>}
          {canEdit && (
            <div className="mt-4 flex items-center gap-3">
              <Button onClick={onSaveClick} disabled={saving || !profile.name.trim()}>
                {saving ? 'Saving…' : 'Save'}
              </Button>
              {saved && <span className="text-sm text-success">Saved.</span>}
            </div>
          )}
          {org && profile && (
            <RenameOrgConfirmDialog
              open={confirmRename}
              onOpenChange={setConfirmRename}
              oldName={org.name}
              newName={profile.name.trim()}
              onConfirm={doSave}
            />
          )}
        </>
      )}
    </Card>
  );
}

const SERVICE_AREA_KEY = '/service-area';

function ServiceAreaCard({ canEdit }: { canEdit: boolean }) {
  const { data, isLoading } = useApi<ServiceArea>(SERVICE_AREA_KEY);
  const [draft, setDraft] = useState<ServiceAreaValues | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!data) return;
    const cities = data.locations
      .filter((l) => l.radius_miles == null)
      .map((l) => ({ name: l.name, region: l.region ?? '', isPrimary: l.is_primary }));
    setDraft({
      mode: data.service_area_mode,
      cities: cities.length > 0 ? cities : [{ ...BLANK_CITY }],
      address_line1: data.address_line1 ?? '',
      address_line2: data.address_line2 ?? '',
      city: data.city ?? '',
      region: data.region ?? '',
      postal_code: data.postal_code ?? '',
      radiusMiles: data.service_radius_miles ?? '',
    });
  }, [data]);

  async function onSave() {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      const body =
        draft.mode === 'cities'
          ? {
              mode: 'cities' as const,
              cities: realCities(draft.cities).map((c) => ({
                name: c.name, region: c.region.trim() || null, isPrimary: c.isPrimary,
              })),
            }
          : {
              mode: 'radius' as const,
              address_line1: draft.address_line1,
              address_line2: draft.address_line2 || null,
              city: draft.city,
              region: draft.region || null,
              postal_code: draft.postal_code || null,
              radiusMiles: Number(draft.radiusMiles),
            };
      await apiFetch(SERVICE_AREA_KEY, { method: 'PUT', body: JSON.stringify(body) });
      await mutate(SERVICE_AREA_KEY);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save your service area.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card id="service-area" className="scroll-mt-20 p-6">
      <div className="mb-1 flex items-center gap-2">
        <MapPin size={18} className="text-primary" />
        <p className="font-display text-lg font-bold tracking-tight">Service area</p>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        Where you work. This drives the coverage-gap report in ScaleSEO — every service you offer is
        checked against every place you serve.
      </p>
      {isLoading || !draft ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <>
          <fieldset disabled={!canEdit} className="contents">
            <ServiceAreaForm values={draft} onChange={setDraft} />
          </fieldset>
          {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
          {canEdit && (
            <div className="mt-4 flex items-center gap-3">
              <Button onClick={onSave} disabled={saving}>
                {saving ? 'Saving…' : 'Save'}
              </Button>
              {saved && <span className="text-sm text-success">Saved.</span>}
            </div>
          )}
        </>
      )}
    </Card>
  );
}

const GROW_SENDER_PROFILE_KEY = '/grow/sender-profile';

function GrowSenderProfileCard({ canEdit }: { canEdit: boolean }) {
  const { data, isLoading } = useApi<GrowSenderProfile>(GROW_SENDER_PROFILE_KEY);
  const [draft, setDraft] = useState<GrowSenderProfileValues | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!data) return;
    setDraft({
      sender_name: data.sender_name ?? '',
      website_url: data.website_url ?? '',
      phone: data.phone ?? '',
      contact_email: data.contact_email ?? '',
      mailing_address: data.mailing_address ?? '',
      product_urls: data.product_urls.length > 0 ? data.product_urls : [{ label: '', url: '' }],
    });
  }, [data]);

  async function onSave() {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      const body = {
        sender_name: draft.sender_name.trim() || null,
        website_url: draft.website_url.trim() || null,
        phone: draft.phone.trim() || null,
        contact_email: draft.contact_email.trim() || null,
        mailing_address: draft.mailing_address.trim() || null,
        product_urls: realProductUrls(draft.product_urls),
      };
      await apiFetch(GROW_SENDER_PROFILE_KEY, { method: 'PUT', body: JSON.stringify(body) });
      await mutate(GROW_SENDER_PROFILE_KEY);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save your Grow sender profile.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="p-6">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <TrendUp size={18} className="text-primary" />
          <p className="font-display text-lg font-bold tracking-tight">Grow sender profile</p>
        </div>
        <Link href="/grow/sending" className="text-sm font-medium text-primary hover:underline">
          Sending domains &amp; mailboxes →
        </Link>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        Who your outreach emails come from. Resolved as merge fields in sequence steps — website and phone
        are optional, but a mailing address is legally required before any real send exists. Verifying a
        sending domain and adding a mailbox happens on the linked page, not here.
      </p>
      {isLoading || !draft ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <>
          <fieldset disabled={!canEdit} className="contents">
            <GrowSenderProfileForm values={draft} onChange={setDraft} />
          </fieldset>
          {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
          {canEdit && (
            <div className="mt-4 flex items-center gap-3">
              <Button onClick={onSave} disabled={saving}>
                {saving ? 'Saving…' : 'Save'}
              </Button>
              {saved && <span className="text-sm text-success">Saved.</span>}
            </div>
          )}
        </>
      )}
    </Card>
  );
}

const ALTERNATE_CHANNEL_KEY = '/grow/alternate-channel/settings';

// docs/specs/grow-recoverable-bucket.md Part C's config surface. Drafting
// itself runs automatically once this is enabled (worker/growWorker.ts via
// lib/growFallbackDraft.ts) — sending is still always one human click,
// reviewed on Grow > Queue's Recoverable bucket, never from here.
function AlternateChannelSettingsCard({ canEdit }: { canEdit: boolean }) {
  const { data, isLoading } = useApi<GrowAlternateChannelSettings>(ALTERNATE_CHANNEL_KEY);
  const { data: mailboxes } = useApi<GrowMailbox[]>('/grow/mailboxes');
  const [draft, setDraft] = useState<GrowAlternateChannelSettings | null>(null);
  const [senderMode, setSenderMode] = useState<'mailbox' | 'adhoc'>('mailbox');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!data) return;
    setDraft(data);
    setSenderMode(data.sender_adhoc_address ? 'adhoc' : 'mailbox');
  }, [data]);

  function toggleTrigger(type: 'block' | 'soft') {
    if (!draft) return;
    const has = draft.trigger_bounce_types.includes(type);
    setDraft({
      ...draft,
      trigger_bounce_types: has
        ? draft.trigger_bounce_types.filter((t) => t !== type)
        : [...draft.trigger_bounce_types, type],
    });
  }

  async function onSave() {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      const body = {
        enabled: draft.enabled,
        sender_mailbox_id: senderMode === 'mailbox' ? (draft.sender_mailbox_id || null) : null,
        sender_adhoc_address: senderMode === 'adhoc' ? (draft.sender_adhoc_address?.trim() || null) : null,
        trigger_bounce_types: draft.trigger_bounce_types,
        business_context: draft.business_context?.trim() || null,
      };
      await apiFetch(ALTERNATE_CHANNEL_KEY, { method: 'PATCH', body: JSON.stringify(body) });
      await mutate(ALTERNATE_CHANNEL_KEY);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save alternate-channel settings.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="p-6">
      <div className="mb-1 flex items-center gap-2">
        <ArrowRight size={18} className="text-primary" />
        <p className="font-display text-lg font-bold tracking-tight">Alternate-channel follow-up</p>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        When a bounce looks recoverable (blocked or temporarily rejected — never a dead address, never one
        the classifier couldn&rsquo;t read), Venturelyx can automatically draft a follow-up through a warmer
        channel. This is for reaching a known contact another way — <strong>not</strong> a way around a block,
        and never a retry-until-it-lands tool. Drafting is automatic; sending is always one human click, reviewed
        on Grow &rsquo;s Queue page.
      </p>
      {isLoading || !draft ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <fieldset disabled={!canEdit} className="contents">
          <label className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
            <span className="text-sm font-medium">Enable alternate-channel follow-up</span>
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
              className="h-5 w-5 rounded border-border accent-[hsl(var(--primary))]"
            />
          </label>

          <div className="mt-3">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Alternate sender</p>
            <p className="mt-1 text-xs text-muted-foreground">
              A typed address is drafted for but never sent by Venturelyx — you&rsquo;d copy and send it yourself.
            </p>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => setSenderMode('mailbox')}
                className={`rounded-full px-3 py-1.5 text-xs font-medium ${senderMode === 'mailbox' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}
              >
                Configured mailbox
              </button>
              <button
                type="button"
                onClick={() => setSenderMode('adhoc')}
                className={`rounded-full px-3 py-1.5 text-xs font-medium ${senderMode === 'adhoc' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'}`}
              >
                Type an address
              </button>
            </div>
            {senderMode === 'mailbox' ? (
              <select
                value={draft.sender_mailbox_id ?? ''}
                onChange={(e) => setDraft({ ...draft, sender_mailbox_id: e.target.value || null })}
                className="mt-2 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
              >
                <option value="">Select a mailbox…</option>
                {mailboxes?.map((m) => <option key={m.id} value={m.id}>{m.address}</option>)}
              </select>
            ) : (
              <>
                <input
                  value={draft.sender_adhoc_address ?? ''}
                  onChange={(e) => setDraft({ ...draft, sender_adhoc_address: e.target.value })}
                  placeholder="you@personaladdress.com"
                  className="mt-2 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
                />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  A personal Gmail caps around 500/day, Workspace around 2,000/day — bulk sending from it can
                  damage that address&rsquo;s own reputation too.
                </p>
              </>
            )}
          </div>

          <div className="mt-3">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Draft on</p>
            <div className="mt-2 flex flex-col gap-2">
              <label className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
                <span className="text-sm">Blocked / auth-failure bounces</span>
                <input
                  type="checkbox"
                  checked={draft.trigger_bounce_types.includes('block')}
                  onChange={() => toggleTrigger('block')}
                  className="h-5 w-5 rounded border-border accent-[hsl(var(--primary))]"
                />
              </label>
              <label className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
                <span className="text-sm">Temporary (soft) bounces</span>
                <input
                  type="checkbox"
                  checked={draft.trigger_bounce_types.includes('soft')}
                  onChange={() => toggleTrigger('soft')}
                  className="h-5 w-5 rounded border-border accent-[hsl(var(--primary))]"
                />
              </label>
              <div className="flex items-center justify-between rounded-lg border border-border bg-muted/30 px-3 py-2.5 opacity-60">
                <span className="text-sm">Unrecognized (unknown) bounces</span>
                <span className="text-xs text-muted-foreground">Always review-only, never auto-drafted</span>
              </div>
            </div>
          </div>

          <div className="mt-3">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Business context for the AI draft</p>
            <textarea
              value={draft.business_context ?? ''}
              onChange={(e) => setDraft({ ...draft, business_context: e.target.value })}
              rows={2}
              placeholder="e.g. CampusPath — K-12 school operations"
              className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
            />
          </div>

          {error && <p className="mt-3 text-sm text-destructive">{error}</p>}
          {canEdit && (
            <div className="mt-4 flex items-center gap-3">
              <Button onClick={onSave} disabled={saving}>
                {saving ? 'Saving…' : 'Save'}
              </Button>
              {saved && <span className="text-sm text-success">Saved.</span>}
            </div>
          )}
        </fieldset>
      )}
    </Card>
  );
}

const LEADSOURCE_SETTINGS_KEY = '/leadsource/settings';
const LEADSOURCE_STATE_SUPPORT_KEY = '/leadsource/state-support';
const ALL_FILING_TYPES = ['DOMP', 'FLAL', 'FORP', 'FORL', 'DOMNP', 'FORNP', 'FORLP', 'DOMLP'] as const;

/** Type a value, press Enter (or click +), to add it as a chip; click a
 *  chip to remove it. Replaces the old fixed BROWARD/PALM BEACH button
 *  list — every state past FL has its own, unbounded set of real county
 *  or city names, not a short hardcoded list this app ships with. */
function TagInput({ label, values, onChange, disabled, placeholder }: {
  label: string; values: string[]; onChange: (next: string[]) => void; disabled?: boolean; placeholder: string;
}) {
  const [input, setInput] = useState('');
  function add() {
    const v = input.trim().toUpperCase();
    if (v && !values.includes(v)) onChange([...values, v]);
    setInput('');
  }
  return (
    <div>
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {values.map((v) => (
          <button
            key={v}
            type="button"
            disabled={disabled}
            onClick={() => onChange(values.filter((x) => x !== v))}
            className="rounded-full bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:opacity-60"
            title="Click to remove"
          >
            {v} ×
          </button>
        ))}
        {!disabled && (
          <div className="flex items-center gap-1">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
              placeholder={placeholder}
              className="w-36 rounded-full border border-border bg-surface px-3 py-1.5 text-xs"
            />
            <button type="button" onClick={add} className="rounded-full bg-muted px-2 py-1.5 text-xs font-medium text-muted-foreground">
              Add
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function StateSettingsRow({ settings, catalogEntry, canEdit, onRemoved }: {
  settings: LeadSourceStateSettings; catalogEntry: LeadSourceStateSupport['catalog'][number] | undefined;
  canEdit: boolean; onRemoved: () => void;
}) {
  const [draft, setDraft] = useState(settings);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const isCounty = catalogEntry?.has_county_field ?? (settings.state === 'FL');

  async function onSave() {
    setSaving(true);
    setSaveError(null);
    try {
      await apiFetch(`/leadsource/settings/${draft.state}`, {
        method: 'PUT',
        body: JSON.stringify({
          counties: draft.counties, cities: draft.cities, filing_types: draft.filing_types,
          file_date_window_days: draft.file_date_window_days, include_dba: draft.include_dba,
        }),
      });
      await mutate(LEADSOURCE_SETTINGS_KEY);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  async function onRemove() {
    if (!window.confirm(`Stop pulling ${catalogEntry?.name ?? draft.state} leads for this business?`)) return;
    await apiFetch(`/leadsource/settings/${draft.state}`, { method: 'DELETE' });
    await mutate(LEADSOURCE_SETTINGS_KEY);
    onRemoved();
  }

  return (
    <div className="rounded-lg border border-border p-4">
      <div className="mb-3 flex items-center justify-between">
        <p className="font-display text-sm font-bold tracking-tight">{catalogEntry?.name ?? draft.state}</p>
        {canEdit && (
          <button type="button" onClick={onRemove} className="text-xs text-destructive hover:underline">Remove</button>
        )}
      </div>
      <fieldset disabled={!canEdit} className="contents">
        {isCounty ? (
          <TagInput
            label="Counties" values={draft.counties} disabled={!canEdit} placeholder="e.g. BROWARD"
            onChange={(counties) => setDraft({ ...draft, counties })}
          />
        ) : (
          <TagInput
            label="Cities" values={draft.cities} disabled={!canEdit} placeholder="e.g. DENVER"
            onChange={(cities) => setDraft({ ...draft, cities })}
          />
        )}

        {draft.state === 'FL' && (
          <>
            <p className="mt-4 text-xs font-medium uppercase tracking-wide text-muted-foreground">Filing types</p>
            <div className="mt-1.5 flex flex-wrap gap-2">
              {ALL_FILING_TYPES.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setDraft({
                    ...draft,
                    filing_types: draft.filing_types.includes(t)
                      ? draft.filing_types.filter((x) => x !== t) : [...draft.filing_types, t],
                  })}
                  className={`rounded-full px-3 py-1.5 text-xs font-medium ${draft.filing_types.includes(t) ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}
                >
                  {t}
                </button>
              ))}
            </div>
            <label className="mt-4 flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
              <span className="text-sm font-medium">Include fictitious name (DBA) filings</span>
              <input
                type="checkbox"
                checked={draft.include_dba}
                onChange={(e) => setDraft({ ...draft, include_dba: e.target.checked })}
                className="h-5 w-5 rounded border-border accent-[hsl(var(--primary))]"
              />
            </label>
          </>
        )}

        <label className="mt-4 flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
          <span className="text-sm font-medium">File date window (days)</span>
          <input
            type="number"
            min={1}
            max={365}
            value={draft.file_date_window_days}
            onChange={(e) => setDraft({ ...draft, file_date_window_days: Number(e.target.value) || 30 })}
            className="w-20 rounded-lg border border-border bg-surface px-2 py-1 text-right text-sm"
          />
        </label>

        {canEdit && (
          <div className="mt-4 flex items-center gap-3">
            <Button onClick={onSave} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
            {saveError && <span className="text-sm text-destructive">{saveError}</span>}
            {saved && <span className="text-sm text-success">Saved.</span>}
          </div>
        )}
      </fieldset>
    </div>
  );
}

function LeadSourceSettingsCard({ canEdit }: { canEdit: boolean }) {
  const { data, isLoading, error } = useApi<LeadSourceSettingsResponse>(LEADSOURCE_SETTINGS_KEY);
  const { data: support } = useApi<LeadSourceStateSupport>(LEADSOURCE_STATE_SUPPORT_KEY);
  const [addingState, setAddingState] = useState('');

  // A 403 here means the module itself is off for this org — not a load
  // failure, just "nothing to configure yet."
  if (error instanceof ApiError && error.code === 'module_disabled') {
    return (
      <Card className="p-6">
        <div className="mb-1 flex items-center gap-2">
          <UsersThree size={18} className="text-primary" />
          <p className="font-display text-lg font-bold tracking-tight">LeadSource</p>
        </div>
        <p className="text-sm text-muted-foreground">
          Not enabled for this business yet — ask your account team to turn it on.
        </p>
      </Card>
    );
  }

  const configuredStates = new Set((data?.states ?? []).map((s) => s.state));
  const catalog = support?.catalog ?? [];
  const availableToAdd = catalog.filter((c) => c.access === 'available' && !configuredStates.has(c.state));
  const comingSoon = catalog.filter((c) => c.access === 'planned');

  async function onAddState() {
    if (!addingState) return;
    await apiFetch(`/leadsource/settings/${addingState}`, {
      method: 'PUT',
      body: JSON.stringify({ counties: [], cities: [], filing_types: [], file_date_window_days: 30, include_dba: false }),
    });
    await mutate(LEADSOURCE_SETTINGS_KEY);
    setAddingState('');
  }

  return (
    <Card className="p-6">
      <div className="mb-1 flex items-center gap-2">
        <MapPin size={18} className="text-primary" />
        <p className="font-display text-lg font-bold tracking-tight">LeadSource</p>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        New business filings, state by state, matched to the counties or cities below and brought into
        Source as leads once a day.
      </p>
      {isLoading || !data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="space-y-4">
          {data.states.map((s) => (
            <StateSettingsRow
              key={s.state} settings={s} canEdit={canEdit}
              catalogEntry={catalog.find((c) => c.state === s.state)}
              onRemoved={() => { /* list refetches via mutate above */ }}
            />
          ))}

          {canEdit && availableToAdd.length > 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-dashed border-border p-3">
              <select
                value={addingState}
                onChange={(e) => setAddingState(e.target.value)}
                className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm"
              >
                <option value="">Add a state…</option>
                {availableToAdd.map((c) => (
                  <option key={c.state} value={c.state}>{c.name}</option>
                ))}
              </select>
              <Button onClick={onAddState} disabled={!addingState}>Add</Button>
            </div>
          )}

          {comingSoon.length > 0 && (
            <p className="text-xs text-muted-foreground">
              <span className="font-medium">Coming soon:</span> {comingSoon.map((c) => c.name).join(', ')}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

const PROVIDER_KEY_KEY = '/leadsource/provider-key';

function LeadSourceProviderKeyCard() {
  const role = useRole();
  const canEdit = atLeast(role, 'owner');
  const { data, isLoading, error } = useApi<LeadSourceProviderKey | null>(PROVIDER_KEY_KEY);
  const [keyDraft, setKeyDraft] = useState('');
  const [capDraft, setCapDraft] = useState('500');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Not enabled for this org at all — same handling as LeadSourceSettingsCard.
  if (error instanceof ApiError && error.code === 'module_disabled') return null;
  if (!canEdit) return null; // owner-only, not shown to other roles at all

  async function onSave() {
    if (!keyDraft.trim()) return;
    setSaving(true);
    setActionError(null);
    try {
      await apiFetch(PROVIDER_KEY_KEY, {
        method: 'PUT',
        body: JSON.stringify({ key: keyDraft.trim(), monthly_search_cap: Number(capDraft) || 500 }),
      });
      setKeyDraft('');
      setTestResult(null);
      await mutate(PROVIDER_KEY_KEY);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not save this key.');
    } finally {
      setSaving(false);
    }
  }

  async function onTest() {
    setTesting(true);
    setActionError(null);
    try {
      const res = await apiFetch<{ result: string; detail: string | null }>(`${PROVIDER_KEY_KEY}/test`, { method: 'POST' });
      setTestResult(res.result);
      await mutate(PROVIDER_KEY_KEY);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not test this key.');
    } finally {
      setTesting(false);
    }
  }

  async function onRemove() {
    setRemoving(true);
    setActionError(null);
    try {
      await apiFetch(PROVIDER_KEY_KEY, { method: 'DELETE' });
      setTestResult(null);
      await mutate(PROVIDER_KEY_KEY);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not remove this key.');
    } finally {
      setRemoving(false);
    }
  }

  return (
    <Card className="p-6">
      <div className="mb-1 flex items-center gap-2">
        <MagnifyingGlass size={18} className="text-primary" />
        <p className="font-display text-lg font-bold tracking-tight">Website search (optional)</p>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        LeadSource finds each new business&apos;s website by trying likely web addresses and checking that
        the site really belongs to that business. Some businesses use a name that doesn&apos;t match their
        web address, so we miss them. Add your own{' '}
        <a href="https://api-dashboard.search.brave.com" target="_blank" rel="noreferrer" className="text-primary underline">
          Brave Search API
        </a>{' '}
        key and we&apos;ll also search the web for those businesses. Brave bills you directly for searches —
        Venturelyx doesn&apos;t add a fee. Brave&apos;s terms don&apos;t allow us to store search results, so a
        website found this way is used to collect the business&apos;s published email and phone, but its link
        isn&apos;t saved.
      </p>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <>
          {data && (
            <div className="mb-4 rounded-lg border border-border p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-medium">Key ending •••{data.key_last4}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                  data.status === 'ok' ? 'bg-success/10 text-success'
                  : data.status === 'untested' ? 'bg-muted text-muted-foreground'
                  : 'bg-destructive/10 text-destructive'
                }`}>
                  {data.status === 'ok' ? 'Working' : data.status === 'untested' ? 'Not tested yet' : data.status === 'invalid' ? 'Invalid key' : 'Quota exceeded'}
                </span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {data.searches_this_month} of {data.monthly_search_cap} searches used this month
                {data.last_tested_at && ` · last tested ${new Date(data.last_tested_at).toLocaleDateString()}`}
              </p>
              {data.last_error && <p className="mt-1 text-xs text-destructive">{data.last_error}</p>}
              <div className="mt-3 flex items-center gap-2">
                <Button variant="ghost" onClick={onTest} disabled={testing}>{testing ? 'Testing…' : 'Test key'}</Button>
                <Button variant="ghost" onClick={onRemove} disabled={removing}>{removing ? 'Removing…' : 'Remove'}</Button>
                {testResult && <span className="text-xs text-muted-foreground">Result: {testResult}</span>}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-end gap-2">
            <div className="flex-1">
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{data ? 'Replace key' : 'Brave API key'}</label>
              <input
                type="password"
                value={keyDraft}
                onChange={(e) => setKeyDraft(e.target.value)}
                placeholder="BSA..."
                autoComplete="new-password"
                className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Monthly search cap</label>
              <input
                type="number" min={1} max={100000} value={capDraft}
                onChange={(e) => setCapDraft(e.target.value)}
                className="w-28 rounded-lg border border-border bg-surface px-3 py-2 text-sm"
              />
            </div>
            <Button onClick={onSave} disabled={saving || !keyDraft.trim()}>{saving ? 'Saving…' : 'Save'}</Button>
          </div>
          {actionError && <p className="mt-2 text-sm text-destructive">{actionError}</p>}
        </>
      )}
    </Card>
  );
}

const NATIONWIDE_PROVIDER_KEY = '/leadsource/nationwide-provider';

/** LeadSource nationwide-expansion task, item 3/4: no vendor has been
 *  picked for the paid multi-state filing feed yet, so this card can
 *  only show the slot itself — whether the account team has turned on
 *  platform-wide access, and a place to paste an org's own key once a
 *  vendor exists to get one from. Nothing here claims a feed is live. */
function LeadSourceNationwideProviderCard() {
  const role = useRole();
  const canEdit = atLeast(role, 'owner');
  const { data, isLoading, error } = useApi<LeadSourceNationwideProvider>(NATIONWIDE_PROVIDER_KEY);
  const [providerDraft, setProviderDraft] = useState('');
  const [keyDraft, setKeyDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  if (error instanceof ApiError && error.code === 'module_disabled') return null;
  if (!canEdit) return null;

  async function onSave() {
    if (!providerDraft.trim() || !keyDraft.trim()) return;
    setSaving(true);
    setActionError(null);
    try {
      await apiFetch(`${NATIONWIDE_PROVIDER_KEY}-key`, {
        method: 'PUT',
        body: JSON.stringify({ provider: providerDraft.trim(), key: keyDraft.trim() }),
      });
      setKeyDraft('');
      setTestResult(null);
      await mutate(NATIONWIDE_PROVIDER_KEY);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not save this key.');
    } finally {
      setSaving(false);
    }
  }

  async function onTest() {
    setTesting(true);
    setActionError(null);
    try {
      const res = await apiFetch<{ result: string; detail: string | null }>(`${NATIONWIDE_PROVIDER_KEY}-key/test`, { method: 'POST' });
      setTestResult(res.detail ?? res.result);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not test this key.');
    } finally {
      setTesting(false);
    }
  }

  async function onRemove() {
    setRemoving(true);
    setActionError(null);
    try {
      await apiFetch(`${NATIONWIDE_PROVIDER_KEY}-key`, { method: 'DELETE' });
      setTestResult(null);
      await mutate(NATIONWIDE_PROVIDER_KEY);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not remove this key.');
    } finally {
      setRemoving(false);
    }
  }

  return (
    <Card className="p-6">
      <div className="mb-1 flex items-center gap-2">
        <MapPin size={18} className="text-primary" />
        <p className="font-display text-lg font-bold tracking-tight">Nationwide provider (optional, coming soon)</p>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        For states LeadSource doesn&apos;t cover yet with a free state feed, a paid nationwide provider can
        fill the gap — no vendor is selected yet. Once one is, your account team can turn on platform access,
        or you can bring your own key for that vendor here.
      </p>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <>
          <div className="mb-4 flex items-center justify-between rounded-lg border border-border p-3 text-sm">
            <span className="font-medium">Platform-wide access</span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${data?.platform_access ? 'bg-success/10 text-success' : 'bg-muted text-muted-foreground'}`}>
              {data?.platform_access ? 'Turned on by your account team' : 'Not turned on'}
            </span>
          </div>

          {data?.byo_key && (
            <div className="mb-4 rounded-lg border border-border p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-medium">{data.byo_key.provider} key ending •••{data.byo_key.key_last4}</span>
                <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                  {data.byo_key.status === 'untested' ? 'Not tested yet' : data.byo_key.status}
                </span>
              </div>
              <div className="mt-3 flex items-center gap-2">
                <Button variant="ghost" onClick={onTest} disabled={testing}>{testing ? 'Checking…' : 'Check status'}</Button>
                <Button variant="ghost" onClick={onRemove} disabled={removing}>{removing ? 'Removing…' : 'Remove'}</Button>
              </div>
              {testResult && <p className="mt-2 text-xs text-muted-foreground">{testResult}</p>}
            </div>
          )}

          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Provider name</label>
              <input
                value={providerDraft}
                onChange={(e) => setProviderDraft(e.target.value)}
                placeholder="e.g. acme-data"
                className="w-40 rounded-lg border border-border bg-surface px-3 py-2 text-sm"
              />
            </div>
            <div className="flex-1">
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{data?.byo_key ? 'Replace key' : 'API key'}</label>
              <input
                type="password"
                value={keyDraft}
                onChange={(e) => setKeyDraft(e.target.value)}
                autoComplete="new-password"
                className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
              />
            </div>
            <Button onClick={onSave} disabled={saving || !providerDraft.trim() || !keyDraft.trim()}>{saving ? 'Saving…' : 'Save'}</Button>
          </div>
          {actionError && <p className="mt-2 text-sm text-destructive">{actionError}</p>}
        </>
      )}
    </Card>
  );
}

const EMAIL_VERIFY_OVERVIEW_KEY = '/settings/email-verify';
const EMAIL_VERIFY_PROVIDERS: EmailVerifyProviderKind[] = ['zerobounce', 'millionverifier', 'neverbounce'];

const EMAIL_VERIFY_PROVIDER_META: Record<EmailVerifyProviderKind, { label: string; url: string }> = {
  zerobounce: { label: 'ZeroBounce', url: 'https://www.zerobounce.net' },
  millionverifier: { label: 'MillionVerifier', url: 'https://www.millionverifier.com' },
  neverbounce: { label: 'NeverBounce', url: 'https://www.neverbounce.com' },
};

function EmailVerifyProvidersCard() {
  const role = useRole();
  const canEdit = atLeast(role, 'owner');
  const { data, isLoading } = useApi<EmailVerifyOverview>(EMAIL_VERIFY_OVERVIEW_KEY);
  const [activating, setActivating] = useState<EmailVerifyProviderKind | null>(null);
  const [activateError, setActivateError] = useState<string | null>(null);

  if (!canEdit) return null; // owner-only, not shown to other roles at all

  async function onActivate(provider: EmailVerifyProviderKind) {
    setActivating(provider);
    setActivateError(null);
    try {
      await apiFetch(`${EMAIL_VERIFY_OVERVIEW_KEY}/active`, { method: 'PUT', body: JSON.stringify({ provider }) });
      await mutate(EMAIL_VERIFY_OVERVIEW_KEY);
    } catch (err) {
      setActivateError(err instanceof ApiError ? err.message : 'Could not switch providers.');
    } finally {
      setActivating(null);
    }
  }

  return (
    <Card className="p-6">
      <div className="mb-1 flex items-center gap-2">
        <ShieldCheck size={18} className="text-primary" />
        <p className="font-display text-lg font-bold tracking-tight">Email verification</p>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        Grow (before enrolling an imported contact) and LeadSource (before marking a found email
        &quot;enriched&quot;) check each address against whichever of these you pick as active, to catch dead
        or risky mailboxes before you send. Each is optional and bills you directly — Venturelyx doesn&apos;t
        add a fee. Without an active, working key, verification is skipped and affected contacts are held,
        not sent to, until you add one or release them yourself.
      </p>

      {isLoading || !data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="flex flex-col gap-4">
          {activateError && <p className="text-sm text-destructive">{activateError}</p>}
          {EMAIL_VERIFY_PROVIDERS.map((provider) => (
            <EmailVerifyProviderRow
              key={provider}
              provider={provider}
              keyRow={data.providers[provider]}
              isActive={data.activeProvider === provider}
              activating={activating === provider}
              onActivate={() => onActivate(provider)}
            />
          ))}
        </div>
      )}
    </Card>
  );
}

function EmailVerifyProviderRow({
  provider, keyRow, isActive, activating, onActivate,
}: {
  provider: EmailVerifyProviderKind;
  keyRow: EmailVerifyProviderKey | null;
  isActive: boolean;
  activating: boolean;
  onActivate: () => void;
}) {
  const meta = EMAIL_VERIFY_PROVIDER_META[provider];
  const keyUrl = `${EMAIL_VERIFY_OVERVIEW_KEY}/providers/${provider}`;
  const [keyDraft, setKeyDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [testResult, setTestResult] = useState<{ result: string; credits: number | null } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const usable = !!keyRow && keyRow.status !== 'invalid';

  async function onSave() {
    if (!keyDraft.trim()) return;
    setSaving(true);
    setActionError(null);
    try {
      await apiFetch(keyUrl, { method: 'PUT', body: JSON.stringify({ apiKey: keyDraft.trim() }) });
      setKeyDraft('');
      setTestResult(null);
      await mutate(EMAIL_VERIFY_OVERVIEW_KEY);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not save this key.');
    } finally {
      setSaving(false);
    }
  }

  async function onTest() {
    setTesting(true);
    setActionError(null);
    try {
      const res = await apiFetch<{ result: string; detail: string | null; credits: number | null }>(
        `${keyUrl}/test`, { method: 'POST' },
      );
      setTestResult({ result: res.result, credits: res.credits });
      await mutate(EMAIL_VERIFY_OVERVIEW_KEY);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not test this key.');
    } finally {
      setTesting(false);
    }
  }

  async function onRemove() {
    setRemoving(true);
    setActionError(null);
    try {
      await apiFetch(keyUrl, { method: 'DELETE' });
      setTestResult(null);
      await mutate(EMAIL_VERIFY_OVERVIEW_KEY);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not remove this key.');
    } finally {
      setRemoving(false);
    }
  }

  return (
    <div className="rounded-lg border border-border p-4">
      <div className="mb-3 flex items-center justify-between">
        <a href={meta.url} target="_blank" rel="noreferrer" className="text-sm font-semibold text-primary underline">
          {meta.label}
        </a>
        <label className={`flex items-center gap-1.5 text-xs ${usable ? 'cursor-pointer text-foreground' : 'cursor-not-allowed text-muted-foreground/50'}`}>
          <input
            type="radio"
            name="email-verify-active"
            checked={isActive}
            disabled={!usable || activating}
            onChange={onActivate}
          />
          {activating ? 'Switching…' : 'Active'}
        </label>
      </div>

      {keyRow && (
        <div className="mb-3 rounded-lg bg-muted/40 p-3 text-sm">
          <div className="flex items-center justify-between">
            <span className="font-medium">Key ending •••{keyRow.key_last4}</span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${
              keyRow.status === 'ok' ? 'bg-success/10 text-success'
              : keyRow.status === 'untested' ? 'bg-muted text-muted-foreground'
              : 'bg-destructive/10 text-destructive'
            }`}>
              {keyRow.status === 'ok' ? 'Working' : keyRow.status === 'untested' ? 'Not tested yet' : keyRow.status === 'invalid' ? 'Invalid key' : 'Could not test'}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {keyRow.status === 'ok' && keyRow.last_credits !== null && `${keyRow.last_credits.toLocaleString()} credits remaining`}
            {keyRow.last_tested_at && ` · last tested ${new Date(keyRow.last_tested_at).toLocaleDateString()}`}
          </p>
          {keyRow.last_error && <p className="mt-1 text-xs text-destructive">{keyRow.last_error}</p>}
          <div className="mt-3 flex items-center gap-2">
            <Button variant="ghost" onClick={onTest} disabled={testing}>{testing ? 'Testing…' : 'Test key'}</Button>
            <Button variant="ghost" onClick={onRemove} disabled={removing}>{removing ? 'Removing…' : 'Remove'}</Button>
            {testResult && (
              <span className="text-xs text-muted-foreground">
                Result: {testResult.result}{testResult.credits !== null && ` (${testResult.credits.toLocaleString()} credits)`}
              </span>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-2">
        <div className="flex-1">
          <label className="mb-1 block text-xs font-medium text-muted-foreground">
            {keyRow ? 'Replace key' : `${meta.label} API key`}
          </label>
          <input
            type="password"
            value={keyDraft}
            onChange={(e) => setKeyDraft(e.target.value)}
            placeholder={keyRow ? 'Leave blank to keep current key' : ''}
            autoComplete="new-password"
            className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
          />
        </div>
        <Button onClick={onSave} disabled={saving || !keyDraft.trim()}>{saving ? 'Saving…' : 'Save'}</Button>
      </div>
      {actionError && <p className="mt-2 text-sm text-destructive">{actionError}</p>}
    </div>
  );
}

const INTAKE_KEYS_KEY = '/settings/operate/intake-keys';

function OperateIntakeKeysCard({ canEdit }: { canEdit: boolean }) {
  const { data, isLoading } = useApi<OperateIntakeKey[]>(INTAKE_KEYS_KEY);
  const [label, setLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [justCreated, setJustCreated] = useState<OperateIntakeKeyCreated | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  async function onCreate() {
    if (!label.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const result = await apiFetch<OperateIntakeKeyCreated>(INTAKE_KEYS_KEY, {
        method: 'POST',
        body: JSON.stringify({ label: label.trim() }),
      });
      setJustCreated(result);
      setLabel('');
      await mutate(INTAKE_KEYS_KEY);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create this key.');
    } finally {
      setCreating(false);
    }
  }

  async function onRevoke(id: string, keyLabel: string) {
    if (!confirm(`Revoke "${keyLabel}"? Any site still sending leads with it will start getting 401s immediately.`)) return;
    setRevokingId(id);
    try {
      await apiFetch(`${INTAKE_KEYS_KEY}/${id}/revoke`, { method: 'POST' });
      await mutate(INTAKE_KEYS_KEY);
    } finally {
      setRevokingId(null);
    }
  }

  const active = (data ?? []).filter((k) => !k.revoked_at);
  const revoked = (data ?? []).filter((k) => k.revoked_at);

  return (
    <Card className="p-6">
      <div className="mb-1 flex items-center gap-2">
        <Key size={18} className="text-primary" />
        <p className="font-display text-lg font-bold tracking-tight">Operate intake keys</p>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        Lets an external website&rsquo;s own lead form post straight into Operate&rsquo;s pipeline —
        <code className="mx-1 rounded bg-muted px-1 py-0.5 text-[11px]">POST /v1/operate/intake</code>
        with <code className="rounded bg-muted px-1 py-0.5 text-[11px]">{'Authorization: Bearer <key>'}</code>.
        The full key is shown once, right after you create it — Venturelyx never stores or displays it again.
      </p>

      {justCreated && (
        <div className="mb-4 rounded-lg border border-warning/40 bg-warning/5 p-3">
          <p className="text-xs font-semibold text-foreground">
            Copy this now — it won&rsquo;t be shown again.
          </p>
          <code className="mt-1.5 block overflow-x-auto rounded bg-surface px-2 py-1.5 text-xs">{justCreated.key}</code>
          <button
            onClick={() => setJustCreated(null)}
            className="mt-2 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            Dismiss
          </button>
        </div>
      )}

      {canEdit && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Key label, e.g. ACSF website"
            className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm"
          />
          <Button onClick={onCreate} disabled={creating || !label.trim()} className="shrink-0">
            {creating ? 'Creating…' : 'Create key'}
          </Button>
        </div>
      )}
      {error && <p className="mb-3 text-sm text-destructive">{error}</p>}

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : active.length === 0 && revoked.length === 0 ? (
        <p className="text-sm text-muted-foreground">No intake keys yet.</p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {active.map((k) => (
            <div key={k.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
              <div>
                <p className="text-sm font-medium">{k.label}</p>
                <p className="text-xs text-muted-foreground">
                  <code>{k.key_prefix}…</code> · created {new Date(k.created_at).toLocaleDateString()} ·{' '}
                  {k.last_used_at ? `last used ${new Date(k.last_used_at).toLocaleString()}` : 'never used'}
                </p>
              </div>
              {canEdit && (
                <Button
                  variant="ghost"
                  onClick={() => onRevoke(k.id, k.label)}
                  disabled={revokingId === k.id}
                  className="min-h-0 px-2.5 py-1.5 text-xs text-destructive"
                >
                  Revoke
                </Button>
              )}
            </div>
          ))}
          {revoked.map((k) => (
            <div key={k.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2 opacity-60">
              <div>
                <p className="text-sm font-medium line-through">{k.label}</p>
                <p className="text-xs text-muted-foreground">
                  <code>{k.key_prefix}…</code> · revoked {new Date(k.revoked_at!).toLocaleString()}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

const LEAD_SETTINGS_KEY = '/settings/leads';

// docs/specs/speed-to-lead.md
function LeadResponseSettingsCard({ canEdit, orgName }: { canEdit: boolean; orgName: string }) {
  const { data, isLoading } = useApi<LeadResponseSettings>(LEAD_SETTINGS_KEY);
  const [draft, setDraft] = useState<LeadResponseSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (data) setDraft(data);
  }, [data]);

  async function onSave() {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      await apiFetch(LEAD_SETTINGS_KEY, {
        method: 'PATCH',
        body: JSON.stringify({
          instantAlertsEnabled: draft.instantAlertsEnabled,
          autoReplyEnabled: draft.autoReplyEnabled,
          autoReplyTemplate: draft.autoReplyTemplate,
          highValueThreshold: draft.highValueThreshold,
        }),
      });
      await mutate(LEAD_SETTINGS_KEY);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save lead response settings.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card id="lead-response" className="scroll-mt-20 p-6">
      <div className="mb-1 flex items-center gap-2">
        <ChartBar size={18} className="text-primary" />
        <p className="font-display text-lg font-bold tracking-tight">Lead response</p>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        A new inbound lead from your website or Growth Scan goes cold fast — these control how quickly
        you and your lead hear about it.
      </p>
      {isLoading || !draft ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <fieldset disabled={!canEdit} className="contents">
          <label className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
            <span>
              <span className="text-sm font-medium">Instant owner alert</span>
              <span className="block text-xs text-muted-foreground">
                Email the owner the moment a new lead comes in.
              </span>
            </span>
            <input
              type="checkbox"
              checked={draft.instantAlertsEnabled}
              onChange={(e) => setDraft({ ...draft, instantAlertsEnabled: e.target.checked })}
              className="h-5 w-5 shrink-0 rounded border-border accent-[hsl(var(--primary))]"
            />
          </label>

          <label className="mt-3 flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
            <span>
              <span className="text-sm font-medium">Auto-reply to the lead</span>
              <span className="block text-xs text-muted-foreground">
                Send the lead a short confirmation by email. At most once per address per day.
              </span>
            </span>
            <input
              type="checkbox"
              checked={draft.autoReplyEnabled}
              onChange={(e) => setDraft({ ...draft, autoReplyEnabled: e.target.checked })}
              className="h-5 w-5 shrink-0 rounded border-border accent-[hsl(var(--primary))]"
            />
          </label>

          {draft.autoReplyEnabled && (
            <div className="mt-3">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Auto-reply template</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Use <code className="rounded bg-muted px-1 py-0.5 text-[11px]">{'{{business_name}}'}</code> anywhere
                you want your business name inserted.
              </p>
              <textarea
                value={draft.autoReplyTemplate}
                onChange={(e) => setDraft({ ...draft, autoReplyTemplate: e.target.value })}
                rows={4}
                className="mt-2 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
              />
              <div className="mt-2 rounded-lg bg-muted/50 p-3">
                <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Preview</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-foreground">
                  {draft.autoReplyTemplate.replace(/\{\{\s*business_name\s*\}\}/g, orgName)}
                </p>
              </div>
            </div>
          )}

          <div className="mt-4 border-t border-border pt-3">
            <label className="block">
              <span className="text-sm font-medium">High-priority budget threshold</span>
              <span className="block text-xs text-muted-foreground">
                A lead whose budget is at or above this gets a High-value badge, sorts first in your leads
                list, and its instant alert subject starts with &quot;HIGH-VALUE&quot;. Leave blank to turn this off.
              </span>
              <div className="mt-2 flex items-center gap-1">
                <span className="text-sm text-muted-foreground">$</span>
                <input
                  type="number"
                  min={0}
                  step={100}
                  value={draft.highValueThreshold ?? ''}
                  onChange={(e) => setDraft({ ...draft, highValueThreshold: e.target.value === '' ? null : Number(e.target.value) })}
                  placeholder="e.g. 10000"
                  className="w-40 rounded-lg border border-border bg-surface px-3 py-2 text-sm"
                />
              </div>
            </label>
          </div>

          {canEdit && (
            <div className="mt-4 flex items-center gap-3">
              <Button onClick={onSave} disabled={saving}>
                {saving ? 'Saving…' : 'Save'}
              </Button>
              {saved && <span className="text-xs text-success">Saved</span>}
            </div>
          )}
          {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
        </fieldset>
      )}
    </Card>
  );
}

const PUSH_PREFS_KEY = '/push/preferences';

const PUSH_TOGGLES: Array<{ key: keyof Omit<PushPreferences, 'subscribed'>; label: string; hint: string }> = [
  { key: 'notify_new_lead', label: 'New lead', hint: 'Any new lead, from a form, your website, or added by hand.' },
  { key: 'notify_high_value_lead', label: 'High-value lead', hint: 'A lead at or above your high-priority budget threshold.' },
  { key: 'notify_approval_pending', label: 'Actions waiting for approval', hint: "Once a day, when Build has drafts in your Approval Inbox." },
];

// Per-device, not per-org-setting — this is this browser asking the OS
// for permission to show notifications, so it lives in Settings but
// isn't gated on canEdit/role the way everything else on this page is.
function PushNotificationsCard() {
  const { data, isLoading } = useApi<PushPreferences>(PUSH_PREFS_KEY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const supported = pushSupported();

  async function onEnable() {
    setBusy(true);
    setError(null);
    try {
      await enablePush();
      await mutate(PUSH_PREFS_KEY);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not enable push notifications.');
    } finally {
      setBusy(false);
    }
  }

  async function onDisable() {
    setBusy(true);
    setError(null);
    try {
      await disablePush();
      await mutate(PUSH_PREFS_KEY);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not turn off push notifications.');
    } finally {
      setBusy(false);
    }
  }

  async function onToggle(key: keyof Omit<PushPreferences, 'subscribed'>, value: boolean) {
    setError(null);
    try {
      await apiFetch(PUSH_PREFS_KEY, { method: 'PATCH', body: JSON.stringify({ [key]: value }) });
      await mutate(PUSH_PREFS_KEY);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save that.');
    }
  }

  return (
    <Card className="p-6">
      <div className="mb-1 flex items-center gap-2">
        <Bell size={18} className="text-primary" />
        <p className="font-display text-lg font-bold tracking-tight">Push notifications</p>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        Opt in on this device to get a notification the moment something needs your attention —
        no app install beyond adding Venturelyx to your home screen.
      </p>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : !supported ? (
        <p className="text-sm text-muted-foreground">Not supported in this browser.</p>
      ) : !data?.subscribed ? (
        <Button onClick={onEnable} disabled={busy}>
          {busy ? 'Enabling…' : 'Enable push notifications on this device'}
        </Button>
      ) : (
        <div className="flex flex-col gap-2">
          {PUSH_TOGGLES.map((t) => (
            <label key={t.key} className="flex items-center justify-between rounded-lg border border-border px-3 py-2.5">
              <span>
                <span className="text-sm font-medium">{t.label}</span>
                <span className="block text-xs text-muted-foreground">{t.hint}</span>
              </span>
              <input
                type="checkbox"
                checked={data[t.key]}
                onChange={(e) => onToggle(t.key, e.target.checked)}
                className="h-5 w-5 shrink-0 rounded border-border accent-[hsl(var(--primary))]"
              />
            </label>
          ))}
          <Button variant="ghost" onClick={onDisable} disabled={busy} className="mt-1 w-fit">
            {busy ? 'Turning off…' : 'Turn off on this device'}
          </Button>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
    </Card>
  );
}

const REVIEWS_SETTINGS_KEY = '/settings/reviews';

function ReviewsSettingsCard({ canEdit }: { canEdit: boolean }) {
  const { data, isLoading } = useApi<ReviewSettings>(REVIEWS_SETTINGS_KEY);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (data) setDraft(data.googleReviewUrl ?? '');
  }, [data]);

  if (!canEdit) return null;

  async function onSave() {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await apiFetch(REVIEWS_SETTINGS_KEY, {
        method: 'PUT',
        body: JSON.stringify({ googleReviewLink: draft.trim() || null }),
      });
      setSaved(true);
      await mutate(REVIEWS_SETTINGS_KEY);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save this link.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card id="reviews" className="scroll-mt-20 p-6">
      <div className="mb-1 flex items-center gap-2">
        <Star size={18} className="text-primary" />
        <p className="font-display text-lg font-bold tracking-tight">Reviews</p>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        Paste the &ldquo;Ask for reviews&rdquo; share link from your Google Business Profile, or just the Place
        ID — this is the link customers are sent when you ask them for a review. Leave it blank if you don&rsquo;t
        have one yet.
      </p>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <>
          <label className="mb-1 block text-xs font-medium text-muted-foreground">Google review link or Place ID</label>
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="https://g.page/r/.../review"
            className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
          />
          <div className="mt-3 flex items-center gap-2">
            <Button onClick={onSave} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
            {saved && <span className="text-xs text-success">Saved.</span>}
            {error && <span className="text-xs text-destructive">{error}</span>}
          </div>
        </>
      )}
    </Card>
  );
}

const META_CAPI_KEY = '/settings/integrations/meta-capi';

function MetaCapiCard({ canEdit }: { canEdit: boolean }) {
  const { data, isLoading } = useApi<MetaCapiIntegration | null>(META_CAPI_KEY);
  const [datasetId, setDatasetId] = useState('');
  const [tokenDraft, setTokenDraft] = useState('');
  const [testEventCode, setTestEventCode] = useState('');
  const [mapLead, setMapLead] = useState(true);
  const [mapQualifiedLead, setMapQualifiedLead] = useState(true);
  const [mapPurchase, setMapPurchase] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; detail: string | null } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!data) return;
    setDatasetId(data.dataset_id);
    setTestEventCode(data.test_event_code ?? '');
    setMapLead(data.map_lead);
    setMapQualifiedLead(data.map_qualified_lead);
    setMapPurchase(data.map_purchase);
  }, [data]);

  if (!canEdit) return null;

  async function onSave() {
    if (!datasetId.trim()) return;
    setSaving(true);
    setActionError(null);
    try {
      await apiFetch(META_CAPI_KEY, {
        method: 'PUT',
        body: JSON.stringify({
          datasetId: datasetId.trim(),
          accessToken: tokenDraft.trim() || undefined,
          testEventCode: testEventCode.trim() || null,
          mapLead, mapQualifiedLead, mapPurchase,
        }),
      });
      setTokenDraft('');
      setTestResult(null);
      await mutate(META_CAPI_KEY);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not save this integration.');
    } finally {
      setSaving(false);
    }
  }

  async function onTest() {
    setTesting(true);
    setActionError(null);
    try {
      const res = await apiFetch<{ ok: boolean; detail: string | null }>(`${META_CAPI_KEY}/test`, { method: 'POST' });
      setTestResult(res);
      await mutate(META_CAPI_KEY);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not send a test event.');
    } finally {
      setTesting(false);
    }
  }

  async function onRemove() {
    setRemoving(true);
    setActionError(null);
    try {
      await apiFetch(META_CAPI_KEY, { method: 'DELETE' });
      setDatasetId('');
      setTestEventCode('');
      setTestResult(null);
      await mutate(META_CAPI_KEY);
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : 'Could not remove this integration.');
    } finally {
      setRemoving(false);
    }
  }

  return (
    <Card className="p-6">
      <div className="mb-1 flex items-center gap-2">
        <ChartBar size={18} className="text-primary" />
        <p className="font-display text-lg font-bold tracking-tight">Meta Pixel + Conversions API</p>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        Sends new leads, qualified leads, and won deals from this business to your Meta (Facebook/Instagram)
        ad account server-side, matched to your browser Pixel by event ID for deduplication. Only leads from
        your website forms or a Growth Scan are sent — never an imported list. See the Help Center article
        for setup.
      </p>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <>
          {data && (
            <div className="mb-4 rounded-lg border border-border p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-medium">Token ending •••{data.access_token_last4}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                  data.status === 'ok' ? 'bg-success/10 text-success'
                  : data.status === 'untested' ? 'bg-muted text-muted-foreground'
                  : 'bg-destructive/10 text-destructive'
                }`}>
                  {data.status === 'ok' ? 'Working' : data.status === 'untested' ? 'Not tested yet' : 'Could not send'}
                </span>
              </div>
              {data.last_tested_at && (
                <p className="mt-1 text-xs text-muted-foreground">
                  last tested {new Date(data.last_tested_at).toLocaleDateString()}
                </p>
              )}
              {data.last_error && <p className="mt-1 text-xs text-destructive">{data.last_error}</p>}
              <div className="mt-3 flex items-center gap-2">
                <Button variant="ghost" onClick={onTest} disabled={testing}>{testing ? 'Sending…' : 'Send test event'}</Button>
                <Button variant="ghost" onClick={onRemove} disabled={removing}>{removing ? 'Removing…' : 'Remove'}</Button>
                {testResult && (
                  <span className={`text-xs ${testResult.ok ? 'text-success' : 'text-destructive'}`}>
                    {testResult.ok ? 'Meta accepted the test event.' : testResult.detail}
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Dataset / Pixel ID</label>
              <input
                type="text"
                value={datasetId}
                onChange={(e) => setDatasetId(e.target.value)}
                className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                {data ? 'Replace CAPI access token' : 'CAPI access token'}
              </label>
              <input
                type="password"
                value={tokenDraft}
                onChange={(e) => setTokenDraft(e.target.value)}
                placeholder={data ? 'Leave blank to keep current token' : ''}
                autoComplete="new-password"
                className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Test event code (optional)</label>
              <input
                type="text"
                value={testEventCode}
                onChange={(e) => setTestEventCode(e.target.value)}
                placeholder="TEST12345"
                className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={mapLead} onChange={(e) => setMapLead(e.target.checked)}
                className="h-4 w-4 rounded border-border accent-[hsl(var(--primary))]" />
              New lead → Lead
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={mapQualifiedLead} onChange={(e) => setMapQualifiedLead(e.target.checked)}
                className="h-4 w-4 rounded border-border accent-[hsl(var(--primary))]" />
              Qualified → QualifiedLead
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={mapPurchase} onChange={(e) => setMapPurchase(e.target.checked)}
                className="h-4 w-4 rounded border-border accent-[hsl(var(--primary))]" />
              Won → Purchase
            </label>
          </div>

          <div className="mt-3">
            <Button onClick={onSave} disabled={saving || !datasetId.trim()}>{saving ? 'Saving…' : 'Save'}</Button>
          </div>
          {actionError && <p className="mt-2 text-sm text-destructive">{actionError}</p>}
        </>
      )}
    </Card>
  );
}

const GSC_STATUS_KEY = '/integrations/gsc/status';

function GscCard({ canEdit }: { canEdit: boolean }) {
  const { data, isLoading } = useApi<GscStatus>(GSC_STATUS_KEY);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // The OAuth flow ends in a full-page redirect back to this route with
  // ?gsc=connected or ?gsc=error&reason=... — read once on mount, then strip
  // it from the URL so a refresh doesn't re-show a stale banner.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const gsc = params.get('gsc');
    if (!gsc) return;
    if (gsc === 'connected') {
      setNotice('Google Search Console connected. Data will appear within a few minutes.');
      mutate(GSC_STATUS_KEY);
    } else if (gsc === 'error') {
      setNotice(`Could not connect Google Search Console (${params.get('reason') ?? 'unknown error'}).`);
    }
    window.history.replaceState(null, '', window.location.pathname);
  }, []);

  async function onDisconnect() {
    setBusy(true);
    try {
      await apiFetch('/integrations/gsc/disconnect', { method: 'POST' });
      await mutate(GSC_STATUS_KEY);
    } catch (err) {
      setNotice(err instanceof ApiError ? err.message : 'Could not disconnect.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card id="gsc" className="scroll-mt-20 p-6">
      <div className="mb-1 flex items-center gap-2">
        <MagnifyingGlass size={18} className="text-primary" />
        <p className="font-display text-lg font-bold tracking-tight">Google Search Console</p>
      </div>
      <p className="mb-4 text-xs text-muted-foreground">
        Powers the Keywords tab in ScaleSEO with real query-level performance — no connection, no
        keyword data.
      </p>
      {notice && <p className="mb-3 text-sm text-muted-foreground">{notice}</p>}
      {isLoading || !data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : data.connected ? (
        <div className="flex items-center justify-between rounded-lg border border-border p-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{data.propertyUrl}</p>
            <p className="text-xs text-muted-foreground">
              {data.lastSyncAt ? `Last synced ${new Date(data.lastSyncAt).toLocaleString()}` : 'Not synced yet'}
            </p>
          </div>
          {canEdit && (
            <Button variant="ghost" onClick={onDisconnect} disabled={busy} className="shrink-0 text-destructive">
              Disconnect
            </Button>
          )}
        </div>
      ) : data.status === 'error' ? (
        // Was connected; Google rejected the refresh token (revoked access,
        // or the grant otherwise expired) — workers/seo/gsc.py flips status
        // to 'error' rather than retrying forever. Distinct from never
        // having connected: this needs "reconnect", not "connect".
        <div className="flex items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/5 p-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-warning">Connection needs to be renewed</p>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {data.propertyUrl}
              {data.lastError ? ` · ${data.lastError}` : ' · Google stopped accepting the saved connection.'}
            </p>
          </div>
          {canEdit && (
            <Button
              variant="ghost"
              className="shrink-0"
              onClick={() => { window.location.href = `${API_BASE}/integrations/gsc/oauth/start`; }}
            >
              Reconnect
            </Button>
          )}
        </div>
      ) : (
        canEdit && (
          <Button onClick={() => { window.location.href = `${API_BASE}/integrations/gsc/oauth/start`; }}>
            Connect Google Search Console
          </Button>
        )
      )}
    </Card>
  );
}

const PROVIDERS: { key: AIProviderPreference; label: string; desc: string }[] = [
  {
    key: 'auto',
    label: 'Auto (best model per task, with fallback)',
    desc: 'Routes each task to Anthropic first, falling back to OpenAI automatically if one is unavailable.',
  },
  {
    key: 'anthropic',
    label: 'Prefer Claude (Anthropic)',
    desc: 'Claude Opus 5 / Sonnet 5 / Haiku 4.5. Falls back to OpenAI on error.',
  },
  {
    key: 'openai',
    label: 'Prefer ChatGPT (OpenAI)',
    desc: 'GPT-5 Pro / GPT-4.1 / GPT-5 Nano. Falls back to Anthropic on error.',
  },
];

function AICard({ canEdit }: { canEdit: boolean }) {
  const { data, isLoading } = useApi<AISettingsResponse>(AI_SETTINGS_KEY);

  const [providerPreference, setProviderPreference] = useState<AIProviderPreference>('auto');
  const [spendCap, setSpendCap] = useState('');
  const [overrides, setOverrides] = useState<Partial<Record<AIFeature, AIModelOverride | null>>>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const [keyDrafts, setKeyDrafts] = useState<Record<AIProvider, string>>({ anthropic: '', openai: '' });
  const [keyBusy, setKeyBusy] = useState<Partial<Record<AIProvider, boolean>>>({});
  const [keyError, setKeyError] = useState<Partial<Record<AIProvider, string | null>>>({});

  useEffect(() => {
    if (data) {
      setProviderPreference(data.providerPreference);
      setSpendCap(data.spendCapMonthly != null ? String(data.spendCapMonthly) : '');
      setOverrides(data.modelOverrides);
    }
  }, [data]);

  async function onSave() {
    setSaving(true);
    setError(null);
    try {
      await apiFetch(AI_SETTINGS_KEY, {
        method: 'PATCH',
        body: JSON.stringify({
          providerPreference,
          spendCapMonthly: spendCap.trim() ? Number(spendCap) : null,
          modelOverrides: overrides,
        }),
      });
      await mutate(AI_SETTINGS_KEY);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  }

  async function saveKey(provider: AIProvider) {
    const apiKey = keyDrafts[provider].trim();
    if (!apiKey) return;
    setKeyBusy((b) => ({ ...b, [provider]: true }));
    setKeyError((e) => ({ ...e, [provider]: null }));
    try {
      await apiFetch(`/settings/ai/keys/${provider}`, { method: 'PUT', body: JSON.stringify({ apiKey }) });
      setKeyDrafts((d) => ({ ...d, [provider]: '' }));
      await mutate(AI_SETTINGS_KEY);
    } catch (err) {
      setKeyError((e) => ({ ...e, [provider]: err instanceof ApiError ? err.message : 'Could not save this key.' }));
    } finally {
      setKeyBusy((b) => ({ ...b, [provider]: false }));
    }
  }

  async function removeKey(provider: AIProvider) {
    setKeyBusy((b) => ({ ...b, [provider]: true }));
    setKeyError((e) => ({ ...e, [provider]: null }));
    try {
      await apiFetch(`/settings/ai/keys/${provider}`, { method: 'DELETE' });
      await mutate(AI_SETTINGS_KEY);
    } catch (err) {
      setKeyError((e) => ({ ...e, [provider]: err instanceof ApiError ? err.message : 'Could not remove this key.' }));
    } finally {
      setKeyBusy((b) => ({ ...b, [provider]: false }));
    }
  }

  if (isLoading || !data) {
    return (
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">Loading…</p>
      </Card>
    );
  }

  const capReached = data.spendCapMonthly != null && data.usageThisMonth.totalEstimatedCost >= data.spendCapMonthly;
  const featureEntries = Object.entries(data.usageThisMonth.byFeature) as Array<
    [AIFeature, { calls: number; tokens: number; estimatedCost: number }]
  >;

  return (
    <Card className="p-6">
      <div className="mb-4 flex items-center gap-2">
        <Cpu size={18} className="text-primary" />
        <p className="font-display text-lg font-bold tracking-tight">AI</p>
      </div>

      <div className="space-y-3">
        {PROVIDERS.map((p) => (
          <button
            key={p.key}
            type="button"
            onClick={() => canEdit && setProviderPreference(p.key)}
            disabled={!canEdit}
            className={`w-full rounded-lg border p-4 text-left transition-colors ${
              providerPreference === p.key ? 'border-primary bg-primary/10' : 'border-border hover:bg-muted'
            } disabled:cursor-not-allowed`}
          >
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">{p.label}</span>
              {providerPreference === p.key && (
                <span className="ml-auto font-mono text-xs text-primary">SELECTED</span>
              )}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{p.desc}</p>
          </button>
        ))}
      </div>

      <div className="mt-6 border-t border-border pt-6">
        <div className="mb-3 flex items-center gap-2">
          <Key size={16} className="text-muted-foreground" />
          <p className="text-sm font-semibold">Your own API keys (optional)</p>
        </div>
        <p className="mb-3 text-xs text-muted-foreground">
          Connect your own Anthropic or OpenAI key to bill calls to your own account instead of the shared
          one. Keys are encrypted at rest and never shown again once saved.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {(['anthropic', 'openai'] as const).map((provider) => {
            const connected = data.connectedProviders.includes(provider);
            const sharedAvailable = provider === 'anthropic' ? data.hasSharedAnthropic : data.hasSharedOpenai;
            return (
              <div key={provider} className="rounded-lg border border-border p-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium capitalize">{provider}</span>
                  <span
                    className={`font-mono text-[10px] uppercase ${connected ? 'text-success' : 'text-muted-foreground'}`}
                  >
                    {connected ? 'Connected' : sharedAvailable ? 'Using shared key' : 'Not configured'}
                  </span>
                </div>
                {canEdit && (
                  <div className="mt-2 flex gap-2">
                    <input
                      type="password"
                      autoComplete="new-password"
                      placeholder={connected ? 'Replace key…' : 'sk-…'}
                      value={keyDrafts[provider]}
                      onChange={(e) => setKeyDrafts((d) => ({ ...d, [provider]: e.target.value }))}
                      className="min-h-[36px] flex-1 rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                    />
                    <Button
                      variant="ghost"
                      onClick={() => saveKey(provider)}
                      disabled={keyBusy[provider] || !keyDrafts[provider].trim()}
                    >
                      Save
                    </Button>
                    {connected && (
                      <Button
                        variant="ghost"
                        onClick={() => removeKey(provider)}
                        disabled={keyBusy[provider]}
                        className="text-destructive"
                      >
                        Remove
                      </Button>
                    )}
                  </div>
                )}
                {keyError[provider] && <p className="mt-1 text-xs text-destructive">{keyError[provider]}</p>}
              </div>
            );
          })}
        </div>
      </div>

      <div className="mt-6 border-t border-border pt-6">
        <div className="mb-3 flex items-center gap-2">
          <ChartBar size={16} className="text-muted-foreground" />
          <p className="text-sm font-semibold">Usage this month</p>
        </div>
        {featureEntries.length === 0 ? (
          <p className="text-sm text-muted-foreground">No AI usage yet this month.</p>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
            {featureEntries.map(([feature, u]) => (
              <div key={feature} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{FEATURE_LABEL[feature] ?? feature}</span>
                <span className="shrink-0 font-mono text-xs text-muted-foreground">
                  {u.calls} call{u.calls === 1 ? '' : 's'} · {u.tokens.toLocaleString()} tokens
                </span>
                <span className="shrink-0 font-mono text-sm font-semibold" data-numeric>
                  ~${u.estimatedCost.toFixed(2)}
                </span>
              </div>
            ))}
            <div className="flex items-center justify-between bg-muted px-3 py-2 text-sm font-semibold">
              <span>Total estimated cost</span>
              <span className="font-mono" data-numeric>
                ~${data.usageThisMonth.totalEstimatedCost.toFixed(2)}
              </span>
            </div>
          </div>
        )}
        <p className="mt-2 text-xs text-muted-foreground/70">
          Estimates only, based on approximate token counts — not a substitute for your provider&apos;s invoice.
        </p>
      </div>

      <div className="mt-6 border-t border-border pt-6">
        <label className="flex flex-col gap-1 text-sm text-muted-foreground">
          Monthly spend cap (optional)
          <div className="flex items-center gap-2">
            <span className="text-sm">$</span>
            <input
              type="number"
              min="0"
              step="1"
              disabled={!canEdit}
              placeholder="No cap"
              value={spendCap}
              onChange={(e) => setSpendCap(e.target.value)}
              className="min-h-[38px] w-32 rounded-lg border border-border bg-background px-2 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
            />
          </div>
        </label>
        <p className="mt-1 text-xs text-muted-foreground">
          AI pauses for the rest of the month once this is reached — everything else keeps working.
        </p>
        {capReached && (
          <p className="mt-2 text-xs font-medium text-destructive">
            AI is currently paused — this month&apos;s cap has been reached.
          </p>
        )}
      </div>

      <div className="mt-6 border-t border-border pt-6">
        <button
          type="button"
          onClick={() => setAdvancedOpen((v) => !v)}
          className="flex w-full items-center justify-between text-sm font-semibold"
        >
          Advanced: per-feature model override
          <CaretDown size={14} weight="bold" className={`transition-transform ${advancedOpen ? 'rotate-180' : ''}`} />
        </button>
        {advancedOpen && (
          <div className="mt-3 space-y-2">
            {(Object.keys(FEATURE_LABEL) as AIFeature[]).map((feature) => {
              const current = overrides[feature];
              const value = current ? `${current.provider}:${current.model}` : '';
              return (
                <label key={feature} className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
                  {FEATURE_LABEL[feature]}
                  <select
                    disabled={!canEdit}
                    value={value}
                    onChange={(e) => {
                      const v = e.target.value;
                      const [provider, model] = v.split(':');
                      setOverrides((o) => ({
                        ...o,
                        [feature]: v && provider && model ? { provider: provider as AIProvider, model } : null,
                      }));
                    }}
                    className="min-h-[36px] w-56 rounded-lg border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
                  >
                    <option value="">Default (tier-based)</option>
                    {data.knownModels.map((m) => (
                      <option key={`${m.provider}:${m.model}`} value={`${m.provider}:${m.model}`}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </label>
              );
            })}
          </div>
        )}
      </div>

      {error && <p className="mt-4 text-sm text-destructive">{error}</p>}
      {canEdit && (
        <div className="mt-6 flex items-center gap-3 border-t border-border pt-6">
          <Button onClick={onSave} disabled={saving}>
            {saving ? 'Saving…' : 'Save AI settings'}
          </Button>
          {saved && <span className="text-sm text-success">Saved.</span>}
        </div>
      )}
    </Card>
  );
}
